"""Project read models for linked records, orders, and timelines."""

from __future__ import annotations

import re
import uuid
from collections.abc import Iterable
from datetime import UTC, date, datetime, time, timedelta
from typing import cast

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.models.agency import AgencyCalendarTopic, AgencyEntry, AgencyProfile
from api.models.announcement import Announcement
from api.models.document import Document
from api.models.email_message import EmailMessage
from api.models.finance import FinanceBudget, FinanceBudgetNode
from api.models.project import Project, ProjectLinkType, ProjectMilestone
from api.models.shop import Order, OrderItem, OrderStatus, Product, ProductCategory, ProductSeries
from api.models.survey import Survey, SurveyResponse
from api.schemas.project import (
    ProjectLinkOut,
    ProjectNext,
    ProjectOrderStats,
    ProjectTimelineItem,
)
from api.services import finance_budget as finance_budget_svc
from api.services.agency_recurrence import monthly_occurrences
from api.services.project_time import TAIPEI
from api.services.shop._receipts import _allocate_topic_amount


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
    topic_id = func.coalesce(Product.category_id, ProductSeries.category_id, Order.category_id)
    rows = (
        await db.execute(
            select(
                Order.id,
                Order.total_price,
                Order.received_amount,
                Order.discount_amount,
                Order.is_paid,
                topic_id,
                func.coalesce(func.sum(OrderItem.unit_price * OrderItem.quantity), 0).label(
                    "topic_subtotal"
                ),
            )
            .select_from(Order)
            .outerjoin(OrderItem, OrderItem.order_id == Order.id)
            .outerjoin(Product, Product.id == OrderItem.product_id)
            .outerjoin(ProductSeries, ProductSeries.id == Product.series_id)
            .where(
                in_category,
                Order.status.notin_([OrderStatus.CANCELLED, OrderStatus.REFUNDED]),
            )
            .group_by(
                Order.id,
                Order.total_price,
                Order.received_amount,
                Order.discount_amount,
                Order.is_paid,
                topic_id,
            )
            .order_by(Order.id, topic_id)
        )
    ).all()
    target_categories = set(category_ids)
    order_amounts: dict[uuid.UUID, tuple[int, int, int, bool]] = {}
    topic_weights: dict[uuid.UUID, dict[uuid.UUID | None, int]] = {}
    for order_id, total, received, discount, is_paid, category_id, subtotal in rows:
        order_amounts[order_id] = (int(total), int(received), int(discount), is_paid)
        topic_weights.setdefault(order_id, {})[category_id] = int(subtotal)

    order_count = 0
    total_amount = 0
    paid_amount = 0
    received_amount = 0
    discount_amount = 0
    unpaid_count = 0
    unpaid_amount = 0

    for order_id, (total, received, discount, is_paid) in order_amounts.items():
        weights = topic_weights[order_id]
        matched_categories = target_categories.intersection(weights)
        if not matched_categories:
            continue
        total_shares = _allocate_topic_amount(total, weights)
        received_shares = _allocate_topic_amount(
            total if is_paid else received, total_shares, denominator=total
        )
        discount_shares = _allocate_topic_amount(discount, weights)
        matched_total = sum(total_shares[category_id] for category_id in matched_categories)
        matched_received = sum(received_shares[category_id] for category_id in matched_categories)
        matched_discount = sum(discount_shares[category_id] for category_id in matched_categories)

        order_count += 1
        total_amount += matched_total
        received_amount += matched_received
        discount_amount += matched_discount
        if is_paid:
            paid_amount += matched_total
        outstanding = max(matched_total - matched_received, 0)
        if outstanding:
            unpaid_count += 1
            unpaid_amount += outstanding

    return ProjectOrderStats(
        order_count=order_count,
        total_amount=total_amount,
        paid_amount=paid_amount,
        received_amount=received_amount,
        discount_amount=discount_amount,
        unpaid_count=unpaid_count,
        unpaid_amount=unpaid_amount,
    )


async def describe_links(db: AsyncSession, project: Project) -> list[ProjectLinkOut]:
    result: list[ProjectLinkOut] = []
    by_type: dict[str, dict[uuid.UUID, tuple[object, ...]]] = {}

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
    budget_details = await _budget_node_details(
        db,
        cast(
            dict[uuid.UUID, tuple[object, ...]],
            by_type.get(ProjectLinkType.BUDGET_NODE, {}),
        ),
    )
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
            at = _entry_start(cast(datetime | None, found[2]), cast(date | None, found[3]))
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


_NAME_NOISE = re.compile(r"[\s\-_｜|：:（）()【】「」]")


def _normalize(text: str) -> str:
    return _NAME_NOISE.sub("", text).lower()


def names_match(project_title: str, candidate: str) -> bool:
    """候選名稱包含活動名稱，或活動名稱包含夠長的候選名稱（避免「活動」這類泛稱）。"""
    key, other = _normalize(project_title), _normalize(candidate)
    if len(key) < 2 or len(other) < 2:
        return False
    return key in other or (len(other) >= 3 and other in key)


def _entry_start(starts_at: datetime | None, occurred_on: date | None) -> datetime | None:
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
    target_type: str, target_id: uuid.UUID, extra: object | None
) -> tuple[str | None, str | None]:
    if target_type == ProjectLinkType.SURVEY:
        return f"/surveys/{target_id}", f"{int(cast(int, extra or 0))} 份回覆"
    if target_type == ProjectLinkType.ANNOUNCEMENT:
        return f"/announcements/{target_id}", "已發布" if extra else "草稿"
    if target_type == ProjectLinkType.DOCUMENT:
        return f"/documents/{target_id}", str(extra) if extra else None
    if target_type == ProjectLinkType.EMAIL_MESSAGE:
        return "/email/logs", f"{int(cast(int, extra or 0))} 位收件人"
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
    items.extend(await topic_timeline(db, project))
    items.sort(key=lambda item: item.starts_at)
    return items


# 重複項目展開的範圍
_TOPIC_WINDOW = (timedelta(days=180), timedelta(days=400))


def topic_matches(project_title: str, topic_name: str) -> bool:
    """同名或互相包含；另外允許「部長會議」對上「部長／長級會議」這種依序縮寫。"""
    if names_match(project_title, topic_name):
        return True
    key, other = _normalize(project_title), _normalize(topic_name)
    if len(key) < 4:
        return False
    rest = iter(other)
    return all(char in rest for char in key)


async def topic_entries(
    db: AsyncSession, project: Project, *, include_linked: bool = False
) -> list[tuple[AgencyEntry, str]]:
    """主題對應到這個活動、還沒被任何活動時程接管的已發布行事曆項目。

    主題有指定活動就照指定；沒指定時以名稱對應。
    """
    topics = (
        await db.execute(
            select(AgencyCalendarTopic.id, AgencyCalendarTopic.name, AgencyCalendarTopic.project_id)
        )
    ).all()
    topic_ids = [
        topic_id
        for topic_id, name, project_id in topics
        if project_id == project.id or (project_id is None and topic_matches(project.title, name))
    ]
    linked = _ids(project, ProjectLinkType.AGENCY_ENTRY)
    if not topic_ids and not (include_linked and linked):
        return []
    already = set(linked)
    owned = select(ProjectMilestone.calendar_entry_id).where(
        ProjectMilestone.calendar_entry_id.is_not(None)
    )
    rows = await db.execute(
        select(AgencyEntry, AgencyProfile.slug)
        .join(AgencyProfile, AgencyProfile.id == AgencyEntry.agency_id)
        .where(
            or_(
                AgencyEntry.topic_id.in_(topic_ids),
                AgencyEntry.id.in_(linked if include_linked else []),
            ),
            AgencyEntry.is_published.is_(True),
            AgencyEntry.occurred_on.is_not(None),
            AgencyEntry.id.not_in(owned),
        )
    )
    return [
        (entry, slug) for entry, slug in rows.all() if include_linked or entry.id not in already
    ]


async def topic_timeline(db: AsyncSession, project: Project) -> list[ProjectTimelineItem]:
    """尚未搬進活動時程的主題項目，先顯示在時間線上。"""
    rows = await topic_entries(db, project)
    today = datetime.now(TAIPEI).date()
    items: list[ProjectTimelineItem] = []
    for entry, slug in rows:
        assert entry.occurred_on is not None
        days = (
            monthly_occurrences(
                entry.occurred_on,
                today - _TOPIC_WINDOW[0],
                today + _TOPIC_WINDOW[1],
                entry.repeat_rule,
                entry.repeat_until,
            )
            if entry.repeat_rule
            else [entry.occurred_on]
        )
        for day in days:
            if day.isoformat() in entry.excluded_dates:
                continue
            offset = day - entry.occurred_on
            starts_at, ends_at, all_day = _entry_times(entry)
            items.append(
                ProjectTimelineItem(
                    label=entry.title,
                    starts_at=starts_at + offset,
                    ends_at=ends_at + offset if ends_at else None,
                    source_type="calendar_topic",
                    href=f"/agencies/{slug}",
                    all_day=all_day,
                )
            )
    return items


def _entry_times(entry: AgencyEntry) -> tuple[datetime, datetime | None, bool]:
    assert entry.occurred_on is not None
    if entry.starts_at:
        return entry.starts_at, entry.ends_at, False
    if entry.time_slots:
        slot = entry.time_slots[0]
        first = datetime.combine(
            entry.occurred_on, time.fromisoformat(slot["start_time"]), tzinfo=TAIPEI
        )
        last_day = entry.end_on or entry.occurred_on
        return (
            first,
            datetime.combine(last_day, time.fromisoformat(slot["end_time"]), tzinfo=TAIPEI),
            False,
        )
    start = datetime.combine(entry.occurred_on, time(), tzinfo=TAIPEI)
    if entry.end_on and entry.end_on > entry.occurred_on:
        return start, datetime.combine(entry.end_on, time(23, 59), tzinfo=TAIPEI), True
    return start, None, True
