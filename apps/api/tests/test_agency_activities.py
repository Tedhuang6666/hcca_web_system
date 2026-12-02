"""公開活動頁：活動掛在主辦機關之下，機關與活動各自只列自己的日程。"""

from __future__ import annotations

import uuid
from datetime import timedelta

from api.core.clock import local_today
from api.models.agency import AgencyCalendarTopic, AgencyEntry, AgencyProfile
from api.models.project import Project, ProjectMilestone


async def _agency(db_session, slug: str) -> AgencyProfile:
    agency = AgencyProfile(slug=slug, branch="executive", name="學生會", is_published=True)
    db_session.add(agency)
    await db_session.flush()
    return agency


def _event(agency: AgencyProfile, title: str, days: int, **values) -> AgencyEntry:
    return AgencyEntry(
        agency_id=agency.id,
        kind="event",
        title=title,
        occurred_on=local_today() + timedelta(days=days),
        is_published=True,
        show_on_calendar=True,
        **values,
    )


async def test_agency_and_activity_pages_list_only_their_own_schedule(client, db_session) -> None:
    agency = await _agency(db_session, f"exec-{uuid.uuid4().hex[:6]}")
    ball = Project(title="聯合舞會", project_type="sale", agency_id=agency.id)
    meeting = Project(title="幹部會議", project_type="meeting", agency_id=agency.id)
    db_session.add_all([ball, meeting])
    await db_session.flush()
    ball_topic = AgencyCalendarTopic(agency_id=agency.id, name="聯合舞會", project_id=ball.id)
    internal = AgencyCalendarTopic(
        agency_id=agency.id, name="幹部會議", project_id=meeting.id, is_public=False
    )
    db_session.add_all([ball_topic, internal])
    await db_session.flush()
    past = _event(agency, "場地勘查", -3, topic_id=ball_topic.id)
    tickets = _event(agency, "門票販售", 5, topic_id=ball_topic.id)
    # 活動時程同步出來、但沒掛主題的項目也屬於活動
    synced = _event(agency, "舞會當天", 20)
    own = _event(agency, "校務會議", 7)
    secret = _event(agency, "幹部會議", 2, topic_id=internal.id)
    db_session.add_all([past, tickets, synced, own, secret])
    await db_session.flush()
    db_session.add(
        ProjectMilestone(
            project_id=ball.id,
            label="舞會當天",
            starts_at=None,
            calendar_entry_id=synced.id,
        )
    )
    await db_session.flush()

    page = (await client.get(f"/agencies/{agency.slug}")).json()
    assert [e["title"] for e in page["entries"]] == ["校務會議"]
    [activity] = page["activities"]
    assert activity["title"] == "聯合舞會"
    assert activity["next_title"] == "門票販售"
    assert (activity["upcoming_count"], activity["total_count"]) == (2, 3)
    assert activity["starts_on"] == past.occurred_on.isoformat()
    assert activity["ends_on"] == synced.occurred_on.isoformat()

    detail = await client.get(f"/agencies/{agency.slug}/activities/{ball.id}")
    assert detail.status_code == 200, detail.text
    body = detail.json()
    assert body["agency"]["slug"] == agency.slug
    assert [e["title"] for e in body["entries"]] == ["場地勘查", "門票販售", "舞會當天"]

    # 僅內部的活動、別的機關網址都看不到
    assert (await client.get(f"/agencies/{agency.slug}/activities/{meeting.id}")).status_code == 404
    other = await _agency(db_session, f"other-{uuid.uuid4().hex[:6]}")
    assert (await client.get(f"/agencies/{other.slug}/activities/{ball.id}")).status_code == 404

    # 網站行事曆點活動日程會打開活動頁
    day = tickets.occurred_on.isoformat()
    events = (await client.get("/agencies/calendar", params={"start": day, "end": day})).json()
    [event] = [e for e in events if e["title"] == "門票販售"]
    assert event["url"] == f"/agencies/{agency.slug}/activities/{ball.id}"


async def test_activity_needs_a_topic_from_the_agency_to_be_public(client, db_session) -> None:
    # 活動負責人自己填了主辦機關，但機關沒有對應主題：不能借機關名義公開
    agency = await _agency(db_session, f"exec-{uuid.uuid4().hex[:6]}")
    other = await _agency(db_session, f"other-{uuid.uuid4().hex[:6]}")
    project = Project(title="冒名活動", project_type="general", agency_id=agency.id)
    db_session.add(project)
    await db_session.flush()
    db_session.add(AgencyCalendarTopic(agency_id=other.id, name="冒名活動", project_id=project.id))
    await db_session.flush()

    page = (await client.get(f"/agencies/{agency.slug}")).json()
    assert page["activities"] == []
    response = await client.get(f"/agencies/{agency.slug}/activities/{project.id}")
    assert response.status_code == 404


async def test_unpublished_agency_hides_its_activities(client, db_session) -> None:
    agency = await _agency(db_session, f"draft-{uuid.uuid4().hex[:6]}")
    agency.is_published = False
    project = Project(title="校園音樂祭", project_type="general", agency_id=agency.id)
    db_session.add(project)
    await db_session.flush()
    response = await client.get(f"/agencies/{agency.slug}/activities/{project.id}")
    assert response.status_code == 404
