"""自治機關專頁業務邏輯。"""

from __future__ import annotations

import uuid
from datetime import datetime, time, timedelta

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.core.clock import TAIPEI, local_today
from api.core.permission_codes import PermissionCode
from api.models.agency import (
    AgencyBranch,
    AgencyCalendarTopic,
    AgencyEntry,
    AgencyProfile,
    UserGoogleCalendarConfig,
)
from api.models.council_proposal import CouncilProposal, CouncilProposalStatus
from api.models.judicial_petition import JudicialPetition, JudicialPetitionStatus
from api.models.org import Org
from api.models.project import Project
from api.models.user import User
from api.schemas.agency import (
    BRANCH_ENTRY_KINDS,
    AgencyActivityOut,
    AgencyEntryCreate,
    AgencyEntryOut,
    AgencyLinkedRecord,
    AgencyListItem,
    AgencyManageOut,
    AgencyProfileOut,
    AgencyPublicOut,
)
from api.services import agency_activities as activities
from api.services import site as site_svc
from api.services.org import get_org_descendant_ids
from api.services.permission import get_user_permission_codes, get_user_permission_codes_by_org

_LINKED_RECORD_LIMIT = 20


class EntryKindNotAllowed(ValueError):
    """公開項目類型不屬於該機關。"""


async def is_site_admin(db: AsyncSession, user: User) -> bool:
    if user.is_superuser:
        return True
    codes = await get_user_permission_codes(db, user.id)
    return bool(codes & {PermissionCode.SITE_MANAGE, PermissionCode.ADMIN_ALL})


async def get_profile(db: AsyncSession, agency_id: uuid.UUID) -> AgencyProfile | None:
    return await db.get(AgencyProfile, agency_id)


async def org_exists(db: AsyncSession, org_id: uuid.UUID) -> bool:
    return await db.get(Org, org_id) is not None


async def get_google_calendar_config(
    db: AsyncSession, user_id: uuid.UUID
) -> UserGoogleCalendarConfig | None:
    return await db.get(UserGoogleCalendarConfig, user_id)


async def get_calendar_topic(
    db: AsyncSession, agency_id: uuid.UUID, topic_id: uuid.UUID
) -> AgencyCalendarTopic | None:
    return await db.scalar(
        select(AgencyCalendarTopic).where(
            AgencyCalendarTopic.id == topic_id,
            AgencyCalendarTopic.agency_id == agency_id,
        )
    )


async def list_calendar_topics(db: AsyncSession, agency_id: uuid.UUID) -> list[AgencyCalendarTopic]:
    return list(
        (
            await db.scalars(
                select(AgencyCalendarTopic)
                .where(AgencyCalendarTopic.agency_id == agency_id)
                .order_by(AgencyCalendarTopic.name)
            )
        ).all()
    )


async def can_assign_project_to_calendar_topic(
    db: AsyncSession, user: User, project_id: uuid.UUID | None
) -> bool:
    if project_id is None:
        return True
    project = await db.get(Project, project_id)
    if project is None or not project.is_active:
        return False
    if project.owner_id == user.id or user.is_superuser:
        return True
    codes = await get_user_permission_codes(db, user.id)
    return bool(codes & {PermissionCode.PROJECT_MANAGE, PermissionCode.ADMIN_ALL})


async def get_entry(
    db: AsyncSession, agency_id: uuid.UUID, entry_id: uuid.UUID
) -> AgencyEntry | None:
    return await db.scalar(
        select(AgencyEntry).where(
            AgencyEntry.id == entry_id,
            AgencyEntry.agency_id == agency_id,
        )
    )


async def get_entry_for_update(
    db: AsyncSession, agency_id: uuid.UUID, entry_id: uuid.UUID
) -> AgencyEntry | None:
    return await db.scalar(
        select(AgencyEntry)
        .where(
            AgencyEntry.id == entry_id,
            AgencyEntry.agency_id == agency_id,
        )
        .with_for_update()
    )


async def list_manageable(db: AsyncSession, user: User) -> list[AgencyManageOut]:
    """網站管理員看到全部；其他人只看到自己組織內有 agency:manage 的機關。"""
    admin = await is_site_admin(db, user)
    stmt = (
        select(AgencyProfile, Org.name)
        .outerjoin(Org, Org.id == AgencyProfile.org_id)
        .order_by(AgencyProfile.sort_order, AgencyProfile.name)
    )
    if not admin:
        codes_by_org = await get_user_permission_codes_by_org(db, user.id)
        org_ids = [
            org_id
            for org_id, codes in codes_by_org.items()
            if PermissionCode.AGENCY_MANAGE in codes
        ]
        if not org_ids:
            return []
        stmt = stmt.where(AgencyProfile.org_id.in_(org_ids))
    rows = (await db.execute(stmt)).all()
    return [
        AgencyManageOut(
            **AgencyProfileOut.model_validate(agency).model_dump(),
            org_name=org_name,
            can_admin=admin,
        )
        for agency, org_name in rows
    ]


async def can_manage(db: AsyncSession, user: User, agency: AgencyProfile) -> bool:
    """物件範圍檢查：維護權限只在機關綁定的組織內有效。"""
    if await is_site_admin(db, user):
        return True
    if agency.org_id is None:
        return False
    codes_by_org = await get_user_permission_codes_by_org(db, user.id)
    return PermissionCode.AGENCY_MANAGE in codes_by_org.get(agency.org_id, frozenset())


async def create_entry(
    db: AsyncSession, agency: AgencyProfile, data: AgencyEntryCreate
) -> AgencyEntry:
    if data.kind not in BRANCH_ENTRY_KINDS[AgencyBranch(agency.branch)]:
        raise EntryKindNotAllowed(data.kind)
    values = data.model_dump()
    normalize_calendar_range(values)
    entry = AgencyEntry(agency_id=agency.id, **values)
    db.add(entry)
    await db.flush()
    return entry


def normalize_calendar_range(values: dict) -> None:
    """Validate the calendar range; time slots apply on each day in the inclusive range."""
    day, end_on = values.get("occurred_on"), values.get("end_on")
    repeat, repeat_until = values.get("repeat_rule"), values.get("repeat_until")
    if repeat and day is None:
        raise ValueError("重複日程需要開始日期")
    if repeat_until is not None and (not repeat or day is None or repeat_until < day):
        raise ValueError("重複結束日期不可早於開始日期")
    slots = values.get("time_slots") or []
    if slots:
        if day is None:
            raise ValueError("多時段日程需要開始日期")
        if end_on is not None and end_on < day:
            raise ValueError("結束日期不可早於開始日期")
        parsed_slots: list[tuple[time, time]] = []
        for slot in slots:
            raw_start = slot["start_time"] if isinstance(slot, dict) else slot.start_time
            raw_end = slot["end_time"] if isinstance(slot, dict) else slot.end_time
            start_time = time.fromisoformat(raw_start) if isinstance(raw_start, str) else raw_start
            end_time = time.fromisoformat(raw_end) if isinstance(raw_end, str) else raw_end
            if end_time <= start_time:
                raise ValueError("時段結束時間必須晚於開始時間")
            parsed_slots.append((start_time, end_time))
        parsed_slots.sort(key=lambda slot: slot[0])
        normalized_slots: list[dict[str, str]] = []
        previous_end: time | None = None
        for start_time, end_time in parsed_slots:
            if previous_end is not None and start_time < previous_end:
                raise ValueError("時段不可重疊，請調整開始與結束時間")
            normalized_slots.append(
                {
                    "start_time": start_time.isoformat(timespec="minutes"),
                    "end_time": end_time.isoformat(timespec="minutes"),
                }
            )
            previous_end = end_time
        values["time_slots"] = normalized_slots
        values["starts_at"] = datetime.combine(
            day, time.fromisoformat(normalized_slots[0]["start_time"]), tzinfo=TAIPEI
        )
        last_slot = (
            normalized_slots[-1] if end_on is not None and end_on > day else normalized_slots[0]
        )
        values["ends_at"] = datetime.combine(
            end_on or day, time.fromisoformat(last_slot["end_time"]), tzinfo=TAIPEI
        )
        values["end_on"] = end_on or day
    elif "time_slots" in values:
        values["time_slots"] = []

    start, end = values.get("starts_at"), values.get("ends_at")
    if (start is None) != (end is None):
        raise ValueError("請同時設定開始與結束時間")
    if start is not None and end is not None:
        if end <= start:
            raise ValueError("結束時間必須晚於開始時間")
        if day != start.astimezone(TAIPEI).date():
            raise ValueError("日期必須與台北時間的開始日期相同")
        values["end_on"] = (end - timedelta(microseconds=1)).astimezone(TAIPEI).date()
    elif end_on is not None and (day is None or end_on < day):
        raise ValueError("結束日期不可早於開始日期")


async def list_entries(
    db: AsyncSession, agency_id: uuid.UUID, *, published_only: bool
) -> list[AgencyEntry]:
    stmt = (
        select(AgencyEntry)
        .where(AgencyEntry.agency_id == agency_id)
        .order_by(
            AgencyEntry.sort_order,
            AgencyEntry.occurred_on.desc().nulls_last(),
            AgencyEntry.created_at.desc(),
        )
    )
    if published_only:
        internal = select(AgencyCalendarTopic.id).where(AgencyCalendarTopic.is_public.is_(False))
        stmt = stmt.where(
            AgencyEntry.is_published.is_(True),
            or_(AgencyEntry.topic_id.is_(None), AgencyEntry.topic_id.not_in(internal)),
        )
    return list((await db.scalars(stmt)).all())


async def list_published(db: AsyncSession) -> list[AgencyProfile]:
    stmt = (
        select(AgencyProfile)
        .where(AgencyProfile.is_published.is_(True))
        .order_by(AgencyProfile.sort_order, AgencyProfile.name)
    )
    return list((await db.scalars(stmt)).all())


# 已受理（經常委會審查）後即公開追蹤；未受理與撤回案不公開。
PUBLIC_PROPOSAL_STATUSES = (
    CouncilProposalStatus.COMMITTEE_REVIEW,
    CouncilProposalStatus.SCHEDULED,
    CouncilProposalStatus.COUNCIL_REVIEW,
    CouncilProposalStatus.PASSED,
    CouncilProposalStatus.REJECTED,
    CouncilProposalStatus.PUBLISHED,
)


async def _linked_records(db: AsyncSession, branch: AgencyBranch) -> list[AgencyLinkedRecord]:
    if branch == AgencyBranch.LEGISLATIVE:
        proposals = await db.scalars(
            select(CouncilProposal)
            .where(CouncilProposal.status.in_(PUBLIC_PROPOSAL_STATUSES))
            .order_by(CouncilProposal.created_at.desc())
            .limit(_LINKED_RECORD_LIMIT)
        )
        return [
            AgencyLinkedRecord(
                id=p.id,
                reference_no=p.serial_number,
                title=p.title,
                category=str(p.case_type),
                status=str(p.status),
                proposer_name=p.proposer_name,
                summary=p.summary,
                submitted_at=p.created_at,
                decided_at=p.decided_at,
            )
            for p in proposals
        ]
    if branch == AgencyBranch.JUDICIAL:
        # 評議結果只公開已公布者，且不帶聲請人姓名與聯絡資料。
        petitions = await db.scalars(
            select(JudicialPetition)
            .where(JudicialPetition.status == JudicialPetitionStatus.PUBLISHED)
            .order_by(JudicialPetition.decided_at.desc().nulls_last())
            .limit(_LINKED_RECORD_LIMIT)
        )
        return [
            AgencyLinkedRecord(
                id=p.id,
                reference_no=p.docket_number,
                title=p.title,
                category=str(p.petition_type),
                status=str(p.status),
                summary=p.decision_summary,
                submitted_at=p.created_at,
                decided_at=p.decided_at,
            )
            for p in petitions
        ]
    return []


async def get_public_proposal(db: AsyncSession, proposal_id: uuid.UUID) -> CouncilProposal | None:
    return await db.scalar(
        select(CouncilProposal).where(
            CouncilProposal.id == proposal_id,
            CouncilProposal.status.in_(PUBLIC_PROPOSAL_STATUSES),
        )
    )


async def _published(db: AsyncSession, slug: str) -> AgencyProfile | None:
    return await db.scalar(
        select(AgencyProfile).where(
            AgencyProfile.slug == slug, AgencyProfile.is_published.is_(True)
        )
    )


async def get_public(db: AsyncSession, slug: str) -> AgencyPublicOut | None:
    agency = await _published(db, slug)
    if agency is None:
        return None
    members = []
    if agency.org_id is not None:
        org_ids = await get_org_descendant_ids(db, agency.org_id)
        members = await site_svc.list_officers(db, org_ids=org_ids)
    entries = await list_entries(db, agency.id, published_only=True)
    topics = await db.execute(
        select(AgencyCalendarTopic.id, AgencyCalendarTopic.name).where(
            AgencyCalendarTopic.agency_id == agency.id, AgencyCalendarTopic.is_public.is_(True)
        )
    )
    owners = await activities.entry_owners(db, agency.id)
    projects = (
        await db.scalars(activities.public_projects(agency.id).order_by(Project.created_at))
    ).all()
    today = local_today()
    return AgencyPublicOut(
        agency=AgencyProfileOut.model_validate(agency),
        # 活動的日程（含已取消、未公開活動的）只在活動頁出現
        entries=[AgencyEntryOut.model_validate(e) for e in entries if e.id not in owners],
        members=members,
        linked_records=await _linked_records(db, AgencyBranch(agency.branch)),
        topic_names={topic_id: name for topic_id, name in topics.all()},
        activities=[
            activities.summarize(p, (e for e in entries if owners.get(e.id) == p.id), today)
            for p in projects
        ],
    )


async def get_public_activity(
    db: AsyncSession, slug: str, project_id: uuid.UUID
) -> AgencyActivityOut | None:
    agency = await _published(db, slug)
    if agency is None:
        return None
    project = await db.scalar(activities.public_projects(agency.id).where(Project.id == project_id))
    if project is None:
        return None
    owners = await activities.entry_owners(db, agency.id)
    entries = sorted(
        (
            e
            for e in await list_entries(db, agency.id, published_only=True)
            if owners.get(e.id) == project.id
        ),
        key=activities.entry_order,
    )
    return AgencyActivityOut(
        agency=AgencyListItem.model_validate(agency),
        activity=activities.summarize(project, entries, local_today()),
        description=project.description,
        location=project.location,
        entries=[AgencyEntryOut.model_validate(e) for e in entries],
    )
