"""公開活動：活動掛在主辦機關之下，機關與活動各自只列自己的日程。"""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from datetime import date

from sqlalchemy import Select, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.models.agency import AgencyCalendarTopic, AgencyEntry
from api.models.project import Project, ProjectMilestone
from api.schemas.agency import AgencyActivityItem


def public_projects(agency_id: uuid.UUID) -> Select[tuple[Project]]:
    """機關底下可公開的活動。

    活動負責人不需機關權限就能填主辦機關，所以只看 agency_id 不夠：必須有該機關的公開主題
    對應此活動（主題只有機關維護者能建立或對應），設為「僅內部」就整個不公開。
    """
    topic = select(AgencyCalendarTopic.id).where(
        AgencyCalendarTopic.project_id == Project.id, AgencyCalendarTopic.agency_id == agency_id
    )
    internal = topic.where(AgencyCalendarTopic.is_public.is_(False))
    return select(Project).where(
        Project.agency_id == agency_id,
        Project.is_active.is_(True),
        topic.exists(),
        ~internal.exists(),
    )


async def entry_owners(db: AsyncSession, agency_id: uuid.UUID) -> dict[uuid.UUID, uuid.UUID]:
    """機關行事曆項目 → 所屬活動：掛活動主題，或由活動時程同步出來的都算。"""
    by_topic = (
        select(AgencyEntry.id, AgencyCalendarTopic.project_id)
        .join(AgencyCalendarTopic, AgencyCalendarTopic.id == AgencyEntry.topic_id)
        .where(AgencyEntry.agency_id == agency_id, AgencyCalendarTopic.project_id.is_not(None))
    )
    by_milestone = (
        select(ProjectMilestone.calendar_entry_id, ProjectMilestone.project_id)
        .join(AgencyEntry, AgencyEntry.id == ProjectMilestone.calendar_entry_id)
        .where(AgencyEntry.agency_id == agency_id)
    )
    owners: dict[uuid.UUID, uuid.UUID] = {}
    for query in (by_topic, by_milestone):
        for entry_id, project_id in (await db.execute(query)).all():
            if entry_id is not None and project_id is not None:
                owners[entry_id] = project_id
    return owners


def entry_order(entry: AgencyEntry) -> tuple[date, float]:
    return (entry.occurred_on or date.max, entry.starts_at.timestamp() if entry.starts_at else 0.0)


def summarize(project: Project, entries: Iterable[AgencyEntry], today: date) -> AgencyActivityItem:
    # shortcut: 每月重複的項目只算第一次日期；活動日程出現重複規則時再展開。
    dated = sorted((e for e in entries if e.occurred_on), key=entry_order)
    upcoming = [e for e in dated if (e.end_on or e.occurred_on or date.min) >= today]
    following = upcoming[0] if upcoming else None
    return AgencyActivityItem(
        id=project.id,
        title=project.title,
        project_type=project.project_type,
        status=project.status,
        starts_on=dated[0].occurred_on if dated else None,
        ends_on=max((e.end_on or e.occurred_on or date.min) for e in dated) if dated else None,
        next_on=following.occurred_on if following else None,
        next_title=following.title if following else None,
        next_starts_at=following.starts_at if following else None,
        upcoming_count=len(upcoming),
        total_count=len(dated),
    )
