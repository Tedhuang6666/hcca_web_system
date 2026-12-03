"""活動與事情工作台：範本、時程、步驟、連結與彙整數字。"""

from __future__ import annotations

import uuid
from collections.abc import Collection
from datetime import UTC, date, datetime, timedelta
from typing import Protocol

from sqlalchemy import Select, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from api.core.maintenance import get_module_maintenance
from api.core.permission_codes import PermissionCode
from api.models.agency import AgencyEntry, AgencyProfile
from api.models.announcement import Announcement
from api.models.document import Document, DocumentCategory
from api.models.email_message import EmailMessage
from api.models.finance import FinanceBudgetNode
from api.models.project import (
    Project,
    ProjectLink,
    ProjectLinkType,
    ProjectMilestone,
    ProjectStatus,
    ProjectStep,
)
from api.models.shop import ProductCategory
from api.models.survey import Survey
from api.models.user import User
from api.schemas.agency import AgencyEntryCreate
from api.schemas.project import (
    ProjectCalendarSyncOut,
    ProjectCreate,
    ProjectMilestoneIn,
    ProjectOrderStats,
    ProjectStepIn,
)
from api.services import agency as agency_svc
from api.services import project_schedule
from api.services.document import check_document_access
from api.services.permission import get_user_permission_codes
from api.services.project_flows import TEMPLATE_LABELS, Flow, flow_for, milestone_times
from api.services.project_time import TAIPEI_OFFSET
from api.services.project_views import _budget_node_details as _budget_node_details
from api.services.project_views import _ids as _ids
from api.services.project_views import _normalize as _normalize
from api.services.project_views import describe_links as describe_links
from api.services.project_views import finance_budget_svc as finance_budget_svc
from api.services.project_views import names_match as names_match
from api.services.project_views import next_up as next_up
from api.services.project_views import order_stats as order_stats
from api.services.project_views import timeline as timeline


class _LinkTarget(Protocol):
    id: uuid.UUID


class ProjectError(ValueError):
    """可顯示給使用者的業務錯誤。"""


def _project_query() -> Select[tuple[Project]]:
    return select(Project).options(
        selectinload(Project.owner),
        selectinload(Project.milestones),
        selectinload(Project.steps),
        selectinload(Project.links),
    )


async def get_project(db: AsyncSession, project_id: uuid.UUID) -> Project | None:
    return await db.scalar(
        _project_query().where(Project.id == project_id, Project.is_active.is_(True))
    )


async def list_projects(db: AsyncSession, *, include_closed: bool) -> list[Project]:
    stmt = _project_query().where(Project.is_active.is_(True))
    if not include_closed:
        stmt = stmt.where(Project.status.in_([ProjectStatus.PLANNING, ProjectStatus.ACTIVE]))
    rows = (await db.execute(stmt.order_by(Project.updated_at.desc()).limit(200))).scalars()
    return list(rows)


async def create_project(db: AsyncSession, data: ProjectCreate, actor_id: uuid.UUID) -> Project:
    values = data.model_dump(exclude={"use_template", "owner_id", "flow", "anchor_date"})
    project = Project(**values, created_by_id=actor_id, owner_id=data.owner_id or actor_id)
    if data.use_template:
        flow = flow_for(data.flow or data.project_type)
        project.milestones = []
        project.steps = []
        _merge_flow(project, flow, data.anchor_date)
    db.add(project)
    await db.flush()
    return await reload(db, project.id)


def _merge_flow(project: Project, flow: Flow, anchor: date | None) -> None:
    """補上流程缺少的里程碑與步驟；既有日期不覆寫，同名未排日期者補上日期。"""
    by_label = {item.label: item for item in project.milestones}
    # 原類型範本留下、還沒排日期的里程碑，換成新流程的項目。
    flow_labels = {label for label, _, _ in flow.milestones}
    kept = [
        item
        for item in project.milestones
        if item.starts_at is not None
        or item.label in flow_labels
        or item.label not in TEMPLATE_LABELS
    ]
    for label, offset, days in flow.milestones:
        starts_at, ends_at = milestone_times(offset, days, anchor)
        row = by_label.get(label)
        if row is None:
            row = ProjectMilestone(label=label)
            kept.append(row)
        if row.starts_at is None:
            row.starts_at, row.ends_at = starts_at, ends_at
    earliest = datetime.min.replace(tzinfo=UTC)
    kept.sort(key=lambda item: (item.starts_at is None, item.starts_at or earliest))
    for index, item in enumerate(kept):
        item.sort_order = index
    project.milestones = kept
    step_labels = {item.label for item in project.steps}
    step_actions = {item.action for item in project.steps if item.action}
    order = len(project.steps)
    for label, action in flow.steps:
        if label in step_labels or (action and action in step_actions and action != "survey_email"):
            continue
        project.steps.append(ProjectStep(label=label, action=action, sort_order=order))
        order += 1


async def apply_flow(db: AsyncSession, project: Project, key: str, anchor: date | None) -> Project:
    _merge_flow(project, flow_for(key), anchor)
    await db.flush()
    return await reload(db, project.id)


async def reload(db: AsyncSession, project_id: uuid.UUID) -> Project:
    """寫入後重新讀取活動與其子項目，不影響 session 內其他物件。"""
    project = await db.scalar(
        _project_query().where(Project.id == project_id).execution_options(populate_existing=True)
    )
    assert project is not None
    return project


async def replace_milestones(
    db: AsyncSession,
    project: Project,
    milestones: list[ProjectMilestoneIn],
    managed_agencies: Collection[uuid.UUID] = (),
) -> Project:
    by_id = {item.id: item for item in project.milestones}
    by_label = {item.label: item for item in project.milestones}
    kept: list[ProjectMilestone] = []
    for index, item in enumerate(milestones):
        # 沿用原列（依 id，其次同名）以保留已同步的行事曆項目
        row = (by_id.pop(item.id, None) if item.id else None) or by_label.get(item.label)
        if row is None or row in kept:
            row = ProjectMilestone(project_id=project.id)
        row.label = item.label
        row.starts_at = item.starts_at
        row.ends_at = item.ends_at
        if item.repeat_daily is not None:
            row.repeat_daily = item.repeat_daily
        row.location = item.location
        row.sort_order = index
        kept.append(row)
    removed = [item for item in project.milestones if item not in kept]
    project.milestones = kept
    await db.flush()
    await project_schedule.delete_entries(db, removed, set(managed_agencies))
    return await reload(db, project.id)


async def replace_steps(
    db: AsyncSession, project: Project, steps: list[ProjectStepIn], actor_id: uuid.UUID
) -> Project:
    existing = {item.id: item for item in project.steps}
    now = datetime.now(UTC)
    kept: list[ProjectStep] = []
    for index, item in enumerate(steps):
        row = (existing.get(item.id) if item.id else None) or ProjectStep(project_id=project.id)
        row.label = item.label
        row.action = item.action
        row.sort_order = index
        if item.done and row.done_at is None:
            row.done_at, row.done_by_id = now, actor_id
        elif not item.done:
            row.done_at, row.done_by_id = None, None
        kept.append(row)
    project.steps = kept
    await db.flush()
    return await reload(db, project.id)


async def set_step_done(
    db: AsyncSession, project: Project, step_id: uuid.UUID, done: bool, actor_id: uuid.UUID
) -> Project:
    step = next((item for item in project.steps if item.id == step_id), None)
    if step is None:
        raise LookupError("步驟不存在")
    step.done_at = datetime.now(UTC) if done else None
    step.done_by_id = actor_id if done else None
    await db.flush()
    return await reload(db, project.id)


_LINK_MODELS = {
    ProjectLinkType.PRODUCT_CATEGORY: ProductCategory,
    ProjectLinkType.SURVEY: Survey,
    ProjectLinkType.ANNOUNCEMENT: Announcement,
    ProjectLinkType.DOCUMENT: Document,
    ProjectLinkType.BUDGET_NODE: FinanceBudgetNode,
    ProjectLinkType.EMAIL_MESSAGE: EmailMessage,
    ProjectLinkType.AGENCY_ENTRY: AgencyEntry,
}


# 連結會把來源的標題與數字帶進活動頁，因此沿用各模組自己的檢視權限
_LINK_PERMISSIONS: dict[str, frozenset[str]] = {
    ProjectLinkType.PRODUCT_CATEGORY: frozenset(
        {
            PermissionCode.SHOP_MANAGE,
            PermissionCode.SHOP_VIEW_ALL,
            PermissionCode.SHOP_MANAGE_ORDERS,
        }
    ),
    ProjectLinkType.SURVEY: frozenset(
        {PermissionCode.SURVEY_MANAGE, PermissionCode.SURVEY_VIEW_ALL, PermissionCode.SURVEY_ADMIN}
    ),
    ProjectLinkType.ANNOUNCEMENT: frozenset(
        {PermissionCode.ANNOUNCEMENT_PUBLISH, PermissionCode.ANNOUNCEMENT_EDIT}
    ),
    ProjectLinkType.BUDGET_NODE: frozenset(
        {
            PermissionCode.FINANCE_VIEW,
            PermissionCode.FINANCE_MANAGE,
            PermissionCode.FINANCE_BUDGET,
            PermissionCode.FINANCE_BUDGET_REVIEW,
        }
    ),
    ProjectLinkType.EMAIL_MESSAGE: frozenset({PermissionCode.EMAIL_VIEW_LOGS}),
    ProjectLinkType.DOCUMENT: frozenset(),
    ProjectLinkType.AGENCY_ENTRY: frozenset(),
}


async def can_link(db: AsyncSession, user: User, target_type: str, target: object) -> bool:
    if target_type == ProjectLinkType.DOCUMENT:
        if not isinstance(target, Document):
            return False
        if user.is_superuser:
            return True
        return await check_document_access(db, target, user.id)
    if user.is_superuser:
        return True
    owned = {
        ProjectLinkType.SURVEY: getattr(target, "created_by", None),
        ProjectLinkType.ANNOUNCEMENT: getattr(target, "author_id", None),
        ProjectLinkType.EMAIL_MESSAGE: getattr(target, "sender_id", None),
    }.get(target_type)
    if owned is not None and owned == user.id:
        return True
    if target_type in (
        ProjectLinkType.ANNOUNCEMENT,
        ProjectLinkType.AGENCY_ENTRY,
    ) and getattr(target, "is_published", False):
        return True
    codes = await get_user_permission_codes(db, user.id)
    return PermissionCode.ADMIN_ALL in codes or bool(_LINK_PERMISSIONS[target_type] & codes)


async def _viewers_can_link(
    db: AsyncSession, project: Project, user: User, target_type: str, target: object
) -> bool:
    """負責人也會看到連結內容，所以操作者與負責人都要有權限。"""
    viewers = [user]
    if project.owner is not None and project.owner.id != user.id:
        viewers.append(project.owner)
    for viewer in viewers:
        if not await can_link(db, viewer, target_type, target):
            return False
    return True


async def add_link(
    db: AsyncSession, project: Project, target_type: str, target_id: uuid.UUID, user: User
) -> Project:
    model = _LINK_MODELS[ProjectLinkType(target_type)]
    target = await db.get(model, target_id)
    # 無權限與不存在回同一個錯誤，不透露資料是否存在
    if target is None or not await _viewers_can_link(db, project, user, target_type, target):
        raise LookupError("找不到要連結的資料")
    if any(
        link.target_type == target_type and link.target_id == target_id for link in project.links
    ):
        return project
    if target_type == ProjectLinkType.PRODUCT_CATEGORY:
        taken = await db.scalar(
            select(ProjectLink.id).where(
                ProjectLink.target_type == target_type,
                ProjectLink.target_id == target_id,
            )
        )
        if taken:
            raise ProjectError("這個商品分類已屬於其他活動")
    db.add(ProjectLink(project_id=project.id, target_type=target_type, target_id=target_id))
    await db.flush()
    return await reload(db, project.id)


async def release_categories(db: AsyncSession, project: Project) -> None:
    """活動移除後釋出商品分類，讓其他活動可以接手。"""
    for link in list(project.links):
        if link.target_type == ProjectLinkType.PRODUCT_CATEGORY:
            await db.delete(link)
    await db.flush()


async def remove_link(db: AsyncSession, project: Project, link_id: uuid.UUID) -> Project:
    link = next((item for item in project.links if item.id == link_id), None)
    if link is None:
        raise LookupError("連結不存在")
    await db.delete(link)
    await db.flush()
    return await reload(db, project.id)


async def sync_calendar(
    db: AsyncSession, project: Project, agency: AgencyProfile, *, publish: bool
) -> ProjectCalendarSyncOut:
    created = updated = skipped = 0
    topic = await project_schedule.ensure_topic(db, project, agency)
    for milestone in project.milestones:
        if milestone.starts_at is None:
            skipped += 1
            continue
        start = milestone.starts_at
        end = milestone.ends_at or start + timedelta(hours=1)
        start_local = (start.astimezone(UTC) + TAIPEI_OFFSET).replace(tzinfo=None)
        end_local = (end.astimezone(UTC) + TAIPEI_OFFSET).replace(tzinfo=None)
        day = start_local.date()
        end_on = end_local.date() if milestone.repeat_daily else None
        time_slots = (
            [
                {
                    "start_time": start_local.strftime("%H:%M"),
                    "end_time": end_local.strftime("%H:%M"),
                }
            ]
            if milestone.repeat_daily
            else []
        )
        # 活動名稱由主題呈現，標題只放這一項的名稱
        title = milestone.label[:200]
        location = milestone.location or project.location
        entry = (
            await db.get(AgencyEntry, milestone.calendar_entry_id)
            if milestone.calendar_entry_id
            else None
        )
        if entry is not None and entry.agency_id == agency.id:
            values = {
                "occurred_on": day,
                "end_on": end_on,
                "starts_at": start,
                "ends_at": end,
                "time_slots": time_slots,
            }
            agency_svc.normalize_calendar_range(values)
            entry.title = title
            entry.location = location
            entry.occurred_on = values["occurred_on"]
            entry.end_on = values["end_on"]
            entry.starts_at = values["starts_at"]
            entry.ends_at = values["ends_at"]
            entry.time_slots = values["time_slots"]
            entry.topic_id = entry.topic_id or topic.id
            if publish:
                entry.is_published = True
            updated += 1
            continue
        entry = await agency_svc.create_entry(
            db,
            agency,
            AgencyEntryCreate(
                kind="event",
                title=title,
                occurred_on=day,
                end_on=end_on,
                starts_at=start,
                ends_at=end,
                time_slots=time_slots,
                location=location,
                show_on_calendar=True,
                show_in_ticker=False,
                is_published=publish,
                topic_id=topic.id,
            ),
        )
        milestone.calendar_entry_id = entry.id
        created += 1
    await db.flush()
    return ProjectCalendarSyncOut(created=created, updated=updated, skipped=skipped)


async def auto_done_steps(
    db: AsyncSession, project: Project, orders: ProjectOrderStats | None
) -> set[uuid.UUID]:
    """依連結資料的實際狀態判斷步驟是否已完成，不必手動打勾。"""
    linked = {link.target_type for link in project.links}
    published = False
    if ids := _ids(project, ProjectLinkType.ANNOUNCEMENT):
        published = bool(
            await db.scalar(
                select(func.count()).where(
                    Announcement.id.in_(ids), Announcement.is_published.is_(True)
                )
            )
        )
    categories: set[str] = set()
    if ids := _ids(project, ProjectLinkType.DOCUMENT):
        categories = {
            str(value)
            for value in (await db.execute(select(Document.category).where(Document.id.in_(ids))))
            .scalars()
            .all()
        }
    dated = [item for item in project.milestones if item.starts_at]
    paid_up = orders is not None and orders.order_count > 0 and orders.unpaid_count == 0
    rules = {
        "link_category": ProjectLinkType.PRODUCT_CATEGORY in linked,
        "survey": ProjectLinkType.SURVEY in linked,
        "announcement": published,
        "meeting_notice": DocumentCategory.MEETING_NOTICE in categories,
        "meeting_record": DocumentCategory.RECORD in categories,
        "payment_reminder": paid_up,
        "class_payments": paid_up,
        "calendar_sync": bool(dated) and all(item.calendar_entry_id for item in dated),
        "budget_node": ProjectLinkType.BUDGET_NODE in linked,
    }
    return {
        step.id
        for step in project.steps
        if step.done_at is None and rules.get(step.action or "", False)
    }


_MODULE_OF = {
    ProjectLinkType.PRODUCT_CATEGORY: "shop",
    ProjectLinkType.SURVEY: "surveys",
    ProjectLinkType.ANNOUNCEMENT: "announcements",
    ProjectLinkType.DOCUMENT: "documents",
    ProjectLinkType.BUDGET_NODE: "finance",
}


async def closed_modules() -> set[str]:
    closed: set[str] = set()
    for target_type, module_id in _MODULE_OF.items():
        state = await get_module_maintenance(module_id)
        if state and state.get("on") and state.get("mode") == "closed":
            closed.add(target_type)
    return closed


def _like(title: str) -> str:
    escaped = title.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


async def discover(db: AsyncSession, project: Project, user: User) -> int:
    """依名稱把各模組的相關資料連到活動；連錯的由使用者移除。"""
    if len(_normalize(project.title)) < 2:
        return 0
    pattern = _like(project.title)
    synced = {item.calendar_entry_id for item in project.milestones if item.calendar_entry_id}
    found: list[tuple[str, _LinkTarget]] = []
    found += [
        (ProjectLinkType.SURVEY, row)
        for row in (
            await db.scalars(
                select(Survey).where(Survey.title.ilike(pattern, escape="\\")).limit(20)
            )
        ).all()
    ]
    found += [
        (ProjectLinkType.ANNOUNCEMENT, row)
        for row in (
            await db.scalars(
                select(Announcement).where(Announcement.title.ilike(pattern, escape="\\")).limit(20)
            )
        ).all()
    ]
    found += [
        (ProjectLinkType.DOCUMENT, row)
        for row in (
            await db.scalars(
                select(Document)
                .where(
                    or_(
                        Document.subject.ilike(pattern, escape="\\"),
                        Document.title.ilike(pattern, escape="\\"),
                    )
                )
                .limit(20)
            )
        ).all()
    ]
    found += [
        (ProjectLinkType.AGENCY_ENTRY, row)
        for row in (
            await db.scalars(
                select(AgencyEntry)
                .where(
                    AgencyEntry.title.ilike(pattern, escape="\\"),
                    AgencyEntry.parent_entry_id.is_(None),
                )
                .limit(20)
            )
        ).all()
        if row.id not in synced
    ]
    # 分類與預算名稱通常比活動名稱短，要雙向比對
    found += [
        (ProjectLinkType.PRODUCT_CATEGORY, row)
        for row in (
            await db.scalars(select(ProductCategory).where(ProductCategory.is_active.is_(True)))
        ).all()
        if names_match(project.title, row.name)
    ]
    found += [
        (ProjectLinkType.BUDGET_NODE, row)
        for row in (
            await db.scalars(
                select(FinanceBudgetNode).where(FinanceBudgetNode.is_active.is_(True)).limit(2000)
            )
        ).all()
        if names_match(project.title, row.name)
    ]

    closed = await closed_modules()
    taken = set(
        (
            await db.scalars(
                select(ProjectLink.target_id).where(
                    ProjectLink.target_type == ProjectLinkType.PRODUCT_CATEGORY
                )
            )
        ).all()
    )
    existing = {(link.target_type, link.target_id) for link in project.links}
    added = 0
    for target_type, target in found:
        target_id = target.id
        if target_type in closed or (target_type, target_id) in existing:
            continue
        if target_type == ProjectLinkType.PRODUCT_CATEGORY and target_id in taken:
            continue
        if not await _viewers_can_link(db, project, user, target_type, target):
            continue
        db.add(ProjectLink(project_id=project.id, target_type=target_type, target_id=target_id))
        existing.add((target_type, target_id))
        added += 1
    if added:
        await db.flush()
    return added
