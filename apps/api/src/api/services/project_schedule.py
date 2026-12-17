"""活動導向的行事曆：活動時程就是機關行事曆，主題（活動標籤）跟著活動走。"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.models.agency import AgencyCalendarTopic, AgencyEntry, AgencyProfile
from api.models.project import Project, ProjectLinkType, ProjectMilestone
from api.services.project_views import _entry_times, topic_entries, topic_matches


async def ensure_topic(
    db: AsyncSession, project: Project, agency: AgencyProfile
) -> AgencyCalendarTopic:
    """沿用已對應或同名的主題，沒有就以活動名稱建立。"""
    topics = (
        await db.scalars(
            select(AgencyCalendarTopic).where(AgencyCalendarTopic.agency_id == agency.id)
        )
    ).all()
    for topic in topics:
        if topic.project_id == project.id:
            return topic
    for topic in topics:
        if topic.project_id is None and topic_matches(project.title, topic.name):
            topic.project_id = project.id
            return topic
    topic = AgencyCalendarTopic(
        agency_id=agency.id, name=project.title[:100], project_id=project.id, links=[]
    )
    db.add(topic)
    await db.flush()
    return topic


async def delete_entries(
    db: AsyncSession, milestones: list[ProjectMilestone], agency_ids: set[uuid.UUID]
) -> None:
    """時程刪掉後，同步出去的行事曆項目也一併移除；只刪操作者能維護的機關項目。"""
    ids = [item.calendar_entry_id for item in milestones if item.calendar_entry_id]
    if ids and agency_ids:
        await db.execute(
            delete(AgencyEntry).where(
                AgencyEntry.id.in_(ids), AgencyEntry.agency_id.in_(agency_ids)
            )
        )


async def adopt_topic_entries(
    db: AsyncSession, project: Project, agency_ids: set[uuid.UUID]
) -> int:
    """把主題對應到此活動的舊行事曆項目搬成活動時程；原項目保留並改由活動接管。

    只接管操作者能維護的機關項目，接管後的項目會隨時程修改或刪除。
    """
    adopted: set[uuid.UUID] = set()
    topic: AgencyCalendarTopic | None = None
    for entry, _ in await topic_entries(db, project, include_linked=True):
        # shortcut: 每月重複的舊項目留在原處；需要時再展開成多筆時程。
        if entry.repeat_rule or entry.agency_id not in agency_ids:
            continue
        if project.agency_id is None:
            project.agency_id = entry.agency_id
        if entry.agency_id != project.agency_id:
            continue
        # 改掛活動自己的主題，後台月曆才會把它當成活動的日程
        if topic is None:
            agency = await db.get(AgencyProfile, entry.agency_id)
            assert agency is not None
            topic = await ensure_topic(db, project, agency)
        entry.topic_id = topic.id
        starts_at, ends_at, _all_day = _entry_times(entry)
        project.milestones.append(
            ProjectMilestone(
                label=entry.title[:100],
                starts_at=starts_at,
                ends_at=ends_at,
                repeat_daily=bool(
                    entry.time_slots and entry.end_on and entry.end_on > entry.occurred_on
                ),
                location=entry.location,
                calendar_entry_id=entry.id,
            )
        )
        adopted.add(entry.id)
    # 已變成時程的項目不再另外以連結顯示
    project.links = [
        link
        for link in project.links
        if not (link.target_type == ProjectLinkType.AGENCY_ENTRY and link.target_id in adopted)
    ]
    earliest = datetime.min.replace(tzinfo=UTC)
    project.milestones.sort(key=lambda item: (item.starts_at is None, item.starts_at or earliest))
    for index, item in enumerate(project.milestones):
        item.sort_order = index
    await db.flush()
    return len(adopted)


async def adopt_calendar_entry(
    db: AsyncSession,
    project: Project,
    entry: AgencyEntry,
    agency_ids: set[uuid.UUID],
) -> Project:
    """把單一機關日程接入活動時程，保留原日程並以同一筆資料同步。"""
    if entry.agency_id not in agency_ids:
        raise LookupError("找不到這筆日程")
    if entry.kind != "event":
        raise ValueError("只有活動日程可以加入活動時程")
    if entry.occurred_on is None:
        raise ValueError("這筆日程尚未設定日期")
    if entry.repeat_rule:
        raise ValueError("重複日程目前需先在活動時程另行設定")
    if len(entry.time_slots) > 1:
        raise ValueError("多時段日程目前無法加入單一活動時程")
    if project.agency_id and project.agency_id != entry.agency_id:
        raise ValueError("活動與日程所屬機關不同")
    existing_project_id = await db.scalar(
        select(ProjectMilestone.project_id).where(ProjectMilestone.calendar_entry_id == entry.id)
    )
    if existing_project_id is not None:
        if existing_project_id == project.id:
            return project
        raise ValueError("這筆日程已加入其他活動")

    agency = await db.get(AgencyProfile, entry.agency_id)
    assert agency is not None
    project.agency_id = entry.agency_id
    topic = await ensure_topic(db, project, agency)
    entry.topic_id = topic.id
    starts_at, ends_at, _all_day = _entry_times(entry)
    project.milestones.append(
        ProjectMilestone(
            label=entry.title[:100],
            starts_at=starts_at,
            ends_at=ends_at,
            repeat_daily=bool(
                entry.time_slots and entry.end_on and entry.end_on > entry.occurred_on
            ),
            location=entry.location,
            calendar_entry_id=entry.id,
        )
    )
    await db.flush()
    return project


async def get_calendar_entry(db: AsyncSession, entry_id: uuid.UUID) -> AgencyEntry | None:
    """Load a calendar entry for the project router's existing access checks."""
    return await db.get(AgencyEntry, entry_id)
