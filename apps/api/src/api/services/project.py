"""活動與事情工作台：範本、時程、步驟、連結與彙整數字。"""

from __future__ import annotations

import re
import uuid
from collections.abc import Iterable
from datetime import UTC, datetime, time, timedelta, timezone
from typing import Any

from sqlalchemy import Select, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from api.core.maintenance import get_module_maintenance
from api.core.permission_codes import PermissionCode
from api.models.agency import AgencyEntry, AgencyProfile
from api.models.announcement import Announcement
from api.models.document import Document, DocumentCategory
from api.models.email_message import EmailMessage
from api.models.finance import FinanceBudget, FinanceBudgetNode
from api.models.project import (
    Project,
    ProjectLink,
    ProjectLinkType,
    ProjectMilestone,
    ProjectStatus,
    ProjectStep,
    ProjectType,
)
from api.models.shop import Order, OrderItem, OrderStatus, Product, ProductCategory, ProductSeries
from api.models.survey import Survey, SurveyResponse
from api.models.user import User
from api.schemas.agency import AgencyEntryCreate
from api.schemas.project import (
    ProjectCalendarSyncOut,
    ProjectCreate,
    ProjectLinkOut,
    ProjectMilestoneIn,
    ProjectNext,
    ProjectOrderStats,
    ProjectStepIn,
    ProjectTimelineItem,
)
from api.services import agency as agency_svc
from api.services import finance_budget as finance_budget_svc
from api.services.document import check_document_access
from api.services.permission import get_user_permission_codes

TAIPEI_OFFSET = timedelta(hours=8)
TAIPEI = timezone(TAIPEI_OFFSET)

# 類型 → (名稱, 預設里程碑, 預設步驟)。步驟 action 對應前端捷徑。
TEMPLATES: dict[str, tuple[str, list[str], list[tuple[str, str | None]]]] = {
    ProjectType.SALE: (
        "商品販售",
        ["開放預購", "預購截止", "繳費截止", "發放取貨"],
        [
            ("連結商品分類", "link_category"),
            ("發布預購公告", "announcement"),
            ("催繳款項", "payment_reminder"),
            ("確認班級收款", "class_payments"),
            ("發放與結算", None),
        ],
    ),
    ProjectType.REGISTRATION: (
        "活動報名",
        ["報名開始", "報名截止", "繳費截止", "活動當天"],
        [
            ("建立報名問卷", "survey"),
            ("發布活動公告", "announcement"),
            ("寄報名成功與繳費通知", "survey_email"),
            ("活動前提醒", "calendar_email"),
            ("活動成果紀錄", None),
        ],
    ),
    ProjectType.RECRUITMENT: (
        "幹部招募",
        ["報名開始", "報名截止", "書審截止", "面試期間", "錄取公布", "第一次召集"],
        [
            ("建立報名問卷", "survey"),
            ("發布招募公告", "announcement"),
            ("寄書審說明", "survey_email"),
            ("寄面試通知", "survey_email"),
            ("指派職位並寄錄取通知", "survey_positions"),
            ("第一次召集通知", "calendar_email"),
        ],
    ),
    ProjectType.MEETING: (
        "會議",
        ["開會時間"],
        [
            ("發開會通知公文", "meeting_notice"),
            ("寄會議通知", "document_email"),
            ("同步到行事曆", "calendar_sync"),
            ("會議紀錄", "meeting_record"),
        ],
    ),
    ProjectType.GENERAL: ("一般事務", ["期限"], []),
}


class ProjectError(ValueError):
    """可顯示給使用者的業務錯誤。"""


def template_for(project_type: str) -> tuple[str, list[str], list[tuple[str, str | None]]]:
    return TEMPLATES.get(project_type, TEMPLATES[ProjectType.GENERAL])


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
    values = data.model_dump(exclude={"use_template", "owner_id"})
    project = Project(**values, created_by_id=actor_id, owner_id=data.owner_id or actor_id)
    if data.use_template:
        _, milestones, steps = template_for(data.project_type)
        project.milestones = [
            ProjectMilestone(label=label, sort_order=index)
            for index, label in enumerate(milestones)
        ]
        project.steps = [
            ProjectStep(label=label, action=action, sort_order=index)
            for index, (label, action) in enumerate(steps)
        ]
    db.add(project)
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
    db: AsyncSession, project: Project, milestones: list[ProjectMilestoneIn]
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
    project.milestones = kept
    await db.flush()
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


def _ids(project: Project, target_type: str) -> list[uuid.UUID]:
    return [link.target_id for link in project.links if link.target_type == target_type]


async def order_stats(db: AsyncSession, category_ids: list[uuid.UUID]) -> ProjectOrderStats | None:
    if not category_ids:
        return None
    in_category = or_(
        Order.category_id.in_(category_ids),
        Order.items.any(
            OrderItem.product.has(
                or_(
                    Product.category_id.in_(category_ids),
                    Product.series.has(ProductSeries.category_id.in_(category_ids)),
                )
            )
        ),
    )
    rows = (
        await db.execute(
            select(Order.is_paid, func.count(), func.coalesce(func.sum(Order.total_price), 0))
            .where(
                in_category,
                Order.status.notin_([OrderStatus.CANCELLED, OrderStatus.REFUNDED]),
            )
            .group_by(Order.is_paid)
        )
    ).all()
    paid = next(((count, amount) for is_paid, count, amount in rows if is_paid), (0, 0))
    unpaid = next(((count, amount) for is_paid, count, amount in rows if not is_paid), (0, 0))
    return ProjectOrderStats(
        order_count=paid[0] + unpaid[0],
        total_amount=int(paid[1]) + int(unpaid[1]),
        paid_amount=int(paid[1]),
        unpaid_count=unpaid[0],
        unpaid_amount=int(unpaid[1]),
    )


async def describe_links(db: AsyncSession, project: Project) -> list[ProjectLinkOut]:
    result: list[ProjectLinkOut] = []
    by_type: dict[str, dict[uuid.UUID, tuple[Any, ...]]] = {}

    async def load(target_type: str, stmt) -> None:
        ids = _ids(project, target_type)
        if not ids:
            return
        by_type[target_type] = {row[0]: row[1:] for row in (await db.execute(stmt(ids))).all()}

    response_counts = (
        select(SurveyResponse.survey_id, func.count().label("n"))
        .group_by(SurveyResponse.survey_id)
        .subquery()
    )
    await load(
        ProjectLinkType.PRODUCT_CATEGORY,
        lambda ids: select(ProductCategory.id, ProductCategory.name).where(
            ProductCategory.id.in_(ids)
        ),
    )
    await load(
        ProjectLinkType.SURVEY,
        lambda ids: (
            select(Survey.id, Survey.title, response_counts.c.n, Survey.status)
            .outerjoin(response_counts, response_counts.c.survey_id == Survey.id)
            .where(Survey.id.in_(ids))
        ),
    )
    await load(
        ProjectLinkType.ANNOUNCEMENT,
        lambda ids: select(Announcement.id, Announcement.title, Announcement.is_published).where(
            Announcement.id.in_(ids)
        ),
    )
    await load(
        ProjectLinkType.DOCUMENT,
        lambda ids: select(
            Document.id,
            func.coalesce(Document.subject, Document.title),
            Document.serial_number,
            Document.classification,
        ).where(Document.id.in_(ids)),
    )
    await load(
        ProjectLinkType.BUDGET_NODE,
        lambda ids: select(
            FinanceBudgetNode.id, FinanceBudgetNode.name, FinanceBudgetNode.budget_id
        ).where(FinanceBudgetNode.id.in_(ids)),
    )
    budget_details = await _budget_node_details(db, by_type.get(ProjectLinkType.BUDGET_NODE, {}))
    await load(
        ProjectLinkType.EMAIL_MESSAGE,
        lambda ids: select(
            EmailMessage.id, EmailMessage.subject, EmailMessage.recipient_count
        ).where(EmailMessage.id.in_(ids)),
    )

    await load(
        ProjectLinkType.AGENCY_ENTRY,
        lambda ids: (
            select(
                AgencyEntry.id,
                AgencyEntry.title,
                AgencyProfile.slug,
                AgencyEntry.starts_at,
                AgencyEntry.occurred_on,
            )
            .join(AgencyProfile, AgencyProfile.id == AgencyEntry.agency_id)
            .where(AgencyEntry.id.in_(ids))
        ),
    )

    for link in project.links:
        found = by_type.get(link.target_type, {}).get(link.target_id)
        if found is None:
            continue  # 來源已刪除
        title, extra = found[0], found[1] if len(found) > 1 else None
        if link.target_type == ProjectLinkType.DOCUMENT and str(found[2]) != "normal":
            title = "限閱公文"
        href, detail = _href_and_detail(link.target_type, link.target_id, extra)
        if link.target_type == ProjectLinkType.BUDGET_NODE:
            detail = budget_details.get(link.target_id)
        if link.target_type == ProjectLinkType.SURVEY:
            detail = f"{_SURVEY_STATUS.get(str(found[2]), str(found[2]))}・{detail}"
        if link.target_type == ProjectLinkType.AGENCY_ENTRY:
            at = _entry_start(found[2], found[3])
            detail = _taipei_label(at) if at else None
        result.append(
            ProjectLinkOut(
                id=link.id,
                target_type=link.target_type,
                target_id=link.target_id,
                title=str(title),
                href=href,
                detail=detail,
            )
        )
    return result


def _subtree_total(node: dict, children: dict, key: str) -> int:
    return int(node[key]) + sum(
        _subtree_total(child, children, key) for child in children.get(node["id"], [])
    )


async def _budget_node_details(db: AsyncSession, nodes: dict) -> dict[uuid.UUID, str]:
    """沿用預算詳情的核定／已用計算，並把子節點加總到所連結的節點。"""
    details: dict[uuid.UUID, str] = {}
    for budget_id in {row[1] for row in nodes.values()}:
        budget = await db.get(FinanceBudget, budget_id)
        if budget is None:
            continue
        tree = (await finance_budget_svc.budget_detail(db, budget))["nodes"]
        children: dict[uuid.UUID | None, list[dict]] = {}
        for node in tree:
            children.setdefault(node["parent_id"], []).append(node)

        for node in tree:
            if node["id"] in nodes:
                allocated = _subtree_total(node, children, "allocated_amount")
                used = _subtree_total(node, children, "used_amount")
                details[node["id"]] = f"核定 NT${allocated:,}・已用 NT${used:,}"
    return details


_SURVEY_STATUS = {"draft": "草稿", "open": "開放中", "closed": "已截止"}


def _entry_start(starts_at: datetime | None, occurred_on) -> datetime | None:
    if starts_at:
        return starts_at
    return datetime.combine(occurred_on, time(), tzinfo=TAIPEI) if occurred_on else None


def _taipei_label(at: datetime) -> str:
    local = at.astimezone(TAIPEI)
    return (
        f"{local.month}/{local.day} {local:%H:%M}"
        if local.time() != time()
        else (f"{local.month}/{local.day}")
    )


def _href_and_detail(
    target_type: str, target_id: uuid.UUID, extra
) -> tuple[str | None, str | None]:
    if target_type == ProjectLinkType.SURVEY:
        return f"/surveys/{target_id}", f"{int(extra or 0)} 份回覆"
    if target_type == ProjectLinkType.ANNOUNCEMENT:
        return f"/announcements/{target_id}", "已發布" if extra else "草稿"
    if target_type == ProjectLinkType.DOCUMENT:
        return f"/documents/{target_id}", str(extra) if extra else None
    if target_type == ProjectLinkType.EMAIL_MESSAGE:
        return "/email/logs", f"{int(extra or 0)} 位收件人"
    if target_type == ProjectLinkType.PRODUCT_CATEGORY:
        return "/shop/council-orders", None
    if target_type == ProjectLinkType.BUDGET_NODE:
        return "/finance", None
    if target_type == ProjectLinkType.AGENCY_ENTRY:
        return f"/agencies/{extra}", None
    return None, None


def next_up(
    project: Project,
    now: datetime | None = None,
    *,
    auto_done: Iterable[uuid.UUID] = (),
    timeline: Iterable[ProjectTimelineItem] = (),
) -> ProjectNext:
    now = now or datetime.now(UTC)
    dates = [
        (item.label, item.starts_at, item.ends_at)
        for item in project.milestones
        if item.starts_at is not None
    ] + [(item.label, item.starts_at, item.ends_at) for item in timeline]
    upcoming = sorted(
        (item for item in dates if (item[2] or item[1]) >= now), key=lambda item: item[1]
    )
    skip = set(auto_done)
    step = next(
        (item for item in project.steps if item.done_at is None and item.id not in skip), None
    )
    return ProjectNext(
        milestone_label=upcoming[0][0] if upcoming else None,
        milestone_at=upcoming[0][1] if upcoming else None,
        step_label=step.label if step else None,
        step_action=step.action if step else None,
    )


async def sync_calendar(
    db: AsyncSession, project: Project, agency: AgencyProfile, *, publish: bool
) -> ProjectCalendarSyncOut:
    created = updated = skipped = 0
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
        title = f"{project.title}｜{milestone.label}"[:200]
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
            ),
        )
        milestone.calendar_entry_id = entry.id
        created += 1
    await db.flush()
    return ProjectCalendarSyncOut(created=created, updated=updated, skipped=skipped)


async def timeline(db: AsyncSession, project: Project) -> list[ProjectTimelineItem]:
    """從連結資料帶出日期，免得同一個日期在活動頁再填一次。"""
    items: list[ProjectTimelineItem] = []

    def add(label: str, at, source: str, href: str | None, end=None) -> None:
        if at is not None:
            items.append(
                ProjectTimelineItem(
                    label=label, starts_at=at, ends_at=end, source_type=source, href=href
                )
            )

    if ids := _ids(project, ProjectLinkType.SURVEY):
        survey_rows = await db.execute(
            select(Survey.id, Survey.title, Survey.opens_at, Survey.closes_at).where(
                Survey.id.in_(ids)
            )
        )
        for survey_id, title, opens_at, closes_at in survey_rows.all():
            href = f"/surveys/{survey_id}"
            add(f"{title} 開放填答", opens_at, ProjectLinkType.SURVEY, href)
            add(f"{title} 截止", closes_at, ProjectLinkType.SURVEY, href)
    if ids := _ids(project, ProjectLinkType.ANNOUNCEMENT):
        announcement_rows = await db.execute(
            select(Announcement.id, Announcement.title, Announcement.published_at).where(
                Announcement.id.in_(ids), Announcement.is_published.is_(True)
            )
        )
        for announcement_id, title, published_at in announcement_rows.all():
            add(
                f"公告：{title}",
                published_at,
                ProjectLinkType.ANNOUNCEMENT,
                f"/announcements/{announcement_id}",
            )
    if ids := _ids(project, ProjectLinkType.AGENCY_ENTRY):
        entry_rows = await db.execute(
            select(
                AgencyEntry.title,
                AgencyEntry.starts_at,
                AgencyEntry.occurred_on,
                AgencyEntry.ends_at,
                AgencyProfile.slug,
            )
            .join(AgencyProfile, AgencyProfile.id == AgencyEntry.agency_id)
            .where(AgencyEntry.id.in_(ids))
        )
        for title, starts_at, occurred_on, ends_at, slug in entry_rows.all():
            add(
                title,
                _entry_start(starts_at, occurred_on),
                ProjectLinkType.AGENCY_ENTRY,
                f"/agencies/{slug}",
                ends_at,
            )
    if ids := _ids(project, ProjectLinkType.DOCUMENT):
        document_rows = await db.execute(
            select(
                Document.id, func.coalesce(Document.subject, Document.title), Document.meeting_time
            ).where(Document.id.in_(ids), Document.meeting_time.is_not(None))
        )
        for document_id, title, meeting_time in document_rows.all():
            add(
                f"開會：{title}",
                meeting_time,
                ProjectLinkType.DOCUMENT,
                f"/documents/{document_id}",
            )
    if ids := _ids(project, ProjectLinkType.PRODUCT_CATEGORY):
        in_category = or_(
            Product.category_id.in_(ids),
            Product.series.has(ProductSeries.category_id.in_(ids)),
        )
        sale_start, sale_end = (
            await db.execute(
                select(func.min(Product.sale_start), func.max(Product.sale_end)).where(in_category)
            )
        ).one()
        add("商品開賣", sale_start, ProjectLinkType.PRODUCT_CATEGORY, "/shop")
        add("商品截止訂購", sale_end, ProjectLinkType.PRODUCT_CATEGORY, "/shop")
    items.sort(key=lambda item: item.starts_at)
    return items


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
_NAME_NOISE = re.compile(r"[\s\-_｜|：:（）()【】「」]")


def _normalize(text: str) -> str:
    return _NAME_NOISE.sub("", text).lower()


def names_match(project_title: str, candidate: str) -> bool:
    """候選名稱包含活動名稱，或活動名稱包含夠長的候選名稱（避免「活動」這類泛稱）。"""
    key, other = _normalize(project_title), _normalize(candidate)
    if len(key) < 2 or len(other) < 2:
        return False
    return key in other or (len(other) >= 3 and other in key)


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
    found: list[tuple[str, object]] = []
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
        target_id = target.id  # type: ignore[attr-defined]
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
