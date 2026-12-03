"""活動與事情工作台 API。"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from api.core.database import get_db
from api.core.permission_codes import PermissionCode
from api.dependencies.auth import get_current_active_user
from api.models.agency import AgencyEntry
from api.models.project import Project
from api.models.user import User
from api.schemas.project import (
    ProjectCalendarSyncOut,
    ProjectCreate,
    ProjectFlowApply,
    ProjectLinkCreate,
    ProjectListItem,
    ProjectMilestoneIn,
    ProjectMilestoneOut,
    ProjectOut,
    ProjectStepIn,
    ProjectStepOut,
    ProjectStepPatch,
    ProjectTemplateMilestone,
    ProjectTemplateOut,
    ProjectUpdate,
)
from api.services import agency as agency_svc
from api.services import audit as audit_svc
from api.services import project as project_svc
from api.services import project_schedule
from api.services.permission import get_user_permission_codes
from api.services.project_flows import FLOWS

router = APIRouter(prefix="/projects", tags=["活動與事情"])

DbDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_active_user)]


async def _can_manage_all(db: AsyncSession, user: User) -> bool:
    if user.is_superuser:
        return True
    codes = await get_user_permission_codes(db, user.id)
    return PermissionCode.PROJECT_MANAGE in codes or PermissionCode.ADMIN_ALL in codes


async def _project_for(db: AsyncSession, user: User, project_id: uuid.UUID) -> Project:
    project = await project_svc.get_project(db, project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="找不到這個活動或事情")
    if project.owner_id != user.id and not await _can_manage_all(db, user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="只有負責人或活動管理者可以操作"
        )
    return project


async def _out(db: AsyncSession, project: Project) -> ProjectOut:
    categories = [
        link.target_id for link in project.links if link.target_type == "product_category"
    ]
    orders = await project_svc.order_stats(db, categories)
    auto_done = await project_svc.auto_done_steps(db, project, orders)
    timeline = await project_svc.timeline(db, project)
    return ProjectOut(
        id=project.id,
        title=project.title,
        project_type=project.project_type,
        status=project.status,
        description=project.description,
        location=project.location,
        org_id=project.org_id,
        owner_id=project.owner_id,
        owner_name=project.owner.display_name if project.owner else None,
        agency_id=project.agency_id,
        milestones=[ProjectMilestoneOut.model_validate(item) for item in project.milestones],
        steps=[
            ProjectStepOut.model_validate(item).model_copy(
                update={"auto_done": item.id in auto_done}
            )
            for item in project.steps
        ],
        links=await project_svc.describe_links(db, project),
        timeline=timeline,
        orders=orders,
        next=project_svc.next_up(project, auto_done=auto_done, timeline=timeline),
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


async def _auto_sync(db: AsyncSession, user: User, project: Project) -> Project:
    """時程有變就同步到機關行事曆；沒有該機關維護權限時維持原狀。"""
    if project.agency_id is None:
        return project
    agency = await agency_svc.get_profile(db, project.agency_id)
    if agency is None or not await agency_svc.can_manage(db, user, agency):
        return project
    await project_svc.sync_calendar(db, project, agency, publish=True)
    return await project_svc.reload(db, project.id)


async def _managed_agencies(db: AsyncSession, user: User) -> set[uuid.UUID]:
    return {agency.id for agency in await agency_svc.list_manageable(db, user)}


async def _default_agency(db: AsyncSession, user: User) -> uuid.UUID | None:
    """新活動預設同步到使用者維護的機關，可維護多個時以行政部門優先。"""
    agencies = await agency_svc.list_manageable(db, user)
    agencies.sort(key=lambda agency: agency.branch != "executive")
    return agencies[0].id if agencies else None


async def _audit(db: AsyncSession, user: User, project: Project, action: str, summary: str) -> None:
    await audit_svc.record(
        db,
        entity_type="project",
        entity_id=str(project.id),
        action=f"project.{action}",
        actor_id=str(user.id),
        actor_email=user.email,
        summary=summary,
    )


@router.get("/templates", response_model=list[ProjectTemplateOut], summary="流程範本")
async def list_templates(_: CurrentUser) -> list[ProjectTemplateOut]:
    return [
        ProjectTemplateOut(
            key=key,
            project_type=flow.project_type,
            label=flow.label,
            hint=flow.hint,
            anchor_label=flow.anchor_label,
            milestones=[
                ProjectTemplateMilestone(label=label, offset_days=offset, days=days)
                for label, offset, days in flow.milestones
            ],
            steps=[ProjectStepIn(label=step, action=action) for step, action in flow.steps],
        )
        for key, flow in FLOWS.items()
    ]


def _check_flow(key: str | None) -> None:
    if key is not None and key not in FLOWS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="沒有這個流程範本"
        )


@router.get("", response_model=list[ProjectListItem], summary="列出活動與事情")
async def list_projects(
    db: DbDep,
    user: CurrentUser,
    include_closed: bool = Query(False, description="包含已完成與取消"),
) -> list[ProjectListItem]:
    rows = await project_svc.list_projects(db, include_closed=include_closed)
    if not await _can_manage_all(db, user):
        rows = [row for row in rows if row.owner_id == user.id]
    items: list[ProjectListItem] = []
    # shortcut: 每個活動各查一次連結狀態，活動數上百時再改批次查詢
    for row in rows:
        categories = [
            link.target_id for link in row.links if link.target_type == "product_category"
        ]
        auto_done = await project_svc.auto_done_steps(
            db, row, await project_svc.order_stats(db, categories)
        )
        timeline = await project_svc.timeline(db, row)
        items.append(
            ProjectListItem(
                id=row.id,
                title=row.title,
                project_type=row.project_type,
                status=row.status,
                agency_id=row.agency_id,
                owner_name=row.owner.display_name if row.owner else None,
                steps_done=sum(
                    step.done_at is not None or step.id in auto_done for step in row.steps
                ),
                steps_total=len(row.steps),
                next=project_svc.next_up(row, auto_done=auto_done, timeline=timeline),
                updated_at=row.updated_at,
            )
        )
    return items


@router.post(
    "", response_model=ProjectOut, status_code=status.HTTP_201_CREATED, summary="新增活動或事情"
)
async def create_project(body: ProjectCreate, db: DbDep, user: CurrentUser) -> ProjectOut:
    if not await _can_manage_all(db, user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="需要權限：project:manage"
        )
    _check_flow(body.flow)
    if body.agency_id is None:
        body = body.model_copy(update={"agency_id": await _default_agency(db, user)})
    project = await project_svc.create_project(db, body, user.id)
    if await project_svc.discover(db, project, user):
        project = await project_svc.reload(db, project.id)
    await _audit(db, user, project, "create", f"新增活動「{project.title}」")
    return await _out(db, await _auto_sync(db, user, project))


@router.post("/{project_id}/flow", response_model=ProjectOut, summary="套用流程範本")
async def apply_flow(
    project_id: uuid.UUID, body: ProjectFlowApply, db: DbDep, user: CurrentUser
) -> ProjectOut:
    _check_flow(body.flow)
    project = await _project_for(db, user, project_id)
    project = await project_svc.apply_flow(db, project, body.flow, body.anchor_date)
    await _audit(db, user, project, "flow", f"「{project.title}」套用{FLOWS[body.flow].label}流程")
    return await _out(db, await _auto_sync(db, user, project))


@router.post(
    "/{project_id}/adopt-calendar",
    response_model=ProjectOut,
    summary="把主題對應的舊行事曆搬進時程",
)
async def adopt_calendar(project_id: uuid.UUID, db: DbDep, user: CurrentUser) -> ProjectOut:
    project = await _project_for(db, user, project_id)
    adopted = await project_schedule.adopt_topic_entries(
        db, project, await _managed_agencies(db, user)
    )
    project = await project_svc.reload(db, project.id)
    if adopted:
        await _audit(
            db, user, project, "adopt_calendar", f"「{project.title}」搬入 {adopted} 筆行事曆"
        )
    return await _out(db, project)


@router.post(
    "/{project_id}/calendar-entries/{entry_id}",
    response_model=ProjectOut,
    summary="把單一行事曆日程加入活動",
)
async def adopt_calendar_entry(
    project_id: uuid.UUID, entry_id: uuid.UUID, db: DbDep, user: CurrentUser
) -> ProjectOut:
    project = await _project_for(db, user, project_id)
    entry = await db.get(AgencyEntry, entry_id)
    if entry is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="找不到這筆日程")
    try:
        project = await project_schedule.adopt_calendar_entry(
            db, project, entry, await _managed_agencies(db, user)
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    project = await project_svc.reload(db, project.id)
    await _audit(
        db, user, project, "adopt_calendar_entry", f"將「{entry.title}」加入「{project.title}」"
    )
    return await _out(db, project)


@router.post(
    "/{project_id}/discover", response_model=ProjectOut, summary="依名稱找出並連結相關資料"
)
async def discover_links(project_id: uuid.UUID, db: DbDep, user: CurrentUser) -> ProjectOut:
    project = await _project_for(db, user, project_id)
    added = await project_svc.discover(db, project, user)
    if added:
        project = await project_svc.reload(db, project.id)
        await _audit(db, user, project, "discover", f"自動連結 {added} 筆資料到「{project.title}」")
    return await _out(db, project)


@router.get("/{project_id}", response_model=ProjectOut, summary="活動或事情詳情")
async def get_project(project_id: uuid.UUID, db: DbDep, user: CurrentUser) -> ProjectOut:
    return await _out(db, await _project_for(db, user, project_id))


@router.patch("/{project_id}", response_model=ProjectOut, summary="更新基本資料")
async def update_project(
    project_id: uuid.UUID, body: ProjectUpdate, db: DbDep, user: CurrentUser
) -> ProjectOut:
    project = await _project_for(db, user, project_id)
    changes = body.model_dump(exclude_unset=True)
    if "owner_id" in changes and not await _can_manage_all(db, user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="只有活動管理者可以更換負責人"
        )
    for key, value in changes.items():
        setattr(project, key, value)
    await db.flush()
    await _audit(db, user, project, "update", f"更新活動「{project.title}」")
    project = await project_svc.reload(db, project.id)
    if "agency_id" in changes:
        project = await _auto_sync(db, user, project)
    return await _out(db, project)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT, summary="移除活動或事情")
async def delete_project(project_id: uuid.UUID, db: DbDep, user: CurrentUser) -> None:
    project = await _project_for(db, user, project_id)
    project.is_active = False
    await project_svc.release_categories(db, project)
    await _audit(db, user, project, "delete", f"移除活動「{project.title}」")


@router.put("/{project_id}/milestones", response_model=ProjectOut, summary="設定時程")
async def put_milestones(
    project_id: uuid.UUID, body: list[ProjectMilestoneIn], db: DbDep, user: CurrentUser
) -> ProjectOut:
    project = await _project_for(db, user, project_id)
    project = await project_svc.replace_milestones(
        db, project, body[:60], await _managed_agencies(db, user)
    )
    await _audit(db, user, project, "milestones", f"更新「{project.title}」時程")
    return await _out(db, await _auto_sync(db, user, project))


@router.put("/{project_id}/steps", response_model=ProjectOut, summary="設定步驟清單")
async def put_steps(
    project_id: uuid.UUID, body: list[ProjectStepIn], db: DbDep, user: CurrentUser
) -> ProjectOut:
    project = await _project_for(db, user, project_id)
    project = await project_svc.replace_steps(db, project, body[:50], user.id)
    return await _out(db, project)


@router.patch("/{project_id}/steps/{step_id}", response_model=ProjectOut, summary="完成或重開步驟")
async def patch_step(
    project_id: uuid.UUID, step_id: uuid.UUID, body: ProjectStepPatch, db: DbDep, user: CurrentUser
) -> ProjectOut:
    project = await _project_for(db, user, project_id)
    try:
        project = await project_svc.set_step_done(db, project, step_id, body.done, user.id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return await _out(db, project)


@router.post("/{project_id}/links", response_model=ProjectOut, summary="連結其他模組資料")
async def add_link(
    project_id: uuid.UUID, body: ProjectLinkCreate, db: DbDep, user: CurrentUser
) -> ProjectOut:
    project = await _project_for(db, user, project_id)
    try:
        project = await project_svc.add_link(db, project, body.target_type, body.target_id, user)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except project_svc.ProjectError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return await _out(db, project)


@router.delete("/{project_id}/links/{link_id}", response_model=ProjectOut, summary="取消連結")
async def remove_link(
    project_id: uuid.UUID, link_id: uuid.UUID, db: DbDep, user: CurrentUser
) -> ProjectOut:
    project = await _project_for(db, user, project_id)
    try:
        project = await project_svc.remove_link(db, project, link_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return await _out(db, project)


@router.post(
    "/{project_id}/calendar-sync",
    response_model=ProjectCalendarSyncOut,
    summary="把有日期的里程碑同步到機關行事曆",
)
async def sync_calendar(
    project_id: uuid.UUID,
    db: DbDep,
    user: CurrentUser,
    publish: bool = Query(False, description="同步後直接公開"),
) -> ProjectCalendarSyncOut:
    project = await _project_for(db, user, project_id)
    if project.agency_id is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="請先選擇要同步的機關行事曆"
        )
    agency = await agency_svc.get_profile(db, project.agency_id)
    if agency is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="機關不存在")
    if not await agency_svc.can_manage(db, user, agency):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="需要該機關行事曆的維護權限"
        )
    try:
        result = await project_svc.sync_calendar(db, project, agency, publish=publish)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc
    await _audit(db, user, project, "calendar_sync", f"同步「{project.title}」時程到行事曆")
    return result
