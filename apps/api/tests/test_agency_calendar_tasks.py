from datetime import date, timedelta
import uuid

import pytest
from sqlalchemy import select

from api.core.celery_app import celery_app
from api.models.agency import AgencyEntry, AgencyProfile
from api.services.agency_calendar_tasks import expire_agency_calendar_flags


def test_expired_calendar_marker_task_is_loaded_and_scheduled_daily() -> None:
    task_name = "api.services.agency_calendar_tasks.clear_expired_calendar_markers"
    schedule = celery_app.conf.beat_schedule["clear-expired-calendar-markers-daily"]

    assert "api.services.agency_calendar_tasks" in celery_app.conf.include
    assert schedule["task"] == task_name
    assert schedule["schedule"].__class__.__name__ == "crontab"


@pytest.mark.asyncio
async def test_expire_agency_calendar_flags_only_clears_ended_events(db_session) -> None:
    today = date(2026, 12, 1)
    agency = AgencyProfile(
        slug=f"calendar-{uuid.uuid4().hex[:8]}",
        branch="legislative",
        name="學生議會",
    )
    db_session.add(agency)
    await db_session.flush()

    ended = AgencyEntry(
        agency_id=agency.id,
        kind="event",
        title="已結束活動",
        occurred_on=today - timedelta(days=4),
        end_on=today - timedelta(days=2),
        show_on_calendar=True,
        emphasis_audience="all",
    )
    ended_series = AgencyEntry(
        agency_id=agency.id,
        kind="event",
        title="已結束重複活動",
        occurred_on=today - timedelta(days=60),
        end_on=today - timedelta(days=59),
        repeat_rule="monthly_date",
        repeat_until=today - timedelta(days=4),
        show_on_calendar=True,
        emphasis_audience="agency_members",
    )
    ongoing_series = AgencyEntry(
        agency_id=agency.id,
        kind="event",
        title="持續重複活動",
        occurred_on=today - timedelta(days=60),
        repeat_rule="monthly_date",
        show_on_calendar=True,
        emphasis_audience="all",
    )
    ongoing_multiday = AgencyEntry(
        agency_id=agency.id,
        kind="event",
        title="進行中的多日活動",
        occurred_on=today - timedelta(days=1),
        end_on=today + timedelta(days=1),
        show_on_calendar=True,
        emphasis_audience="all",
    )
    today_event = AgencyEntry(
        agency_id=agency.id,
        kind="event",
        title="今日活動",
        occurred_on=today,
        show_on_calendar=True,
        emphasis_audience="all",
    )
    undated = AgencyEntry(
        agency_id=agency.id,
        kind="event",
        title="未定日期",
        show_on_calendar=True,
        emphasis_audience="all",
    )
    db_session.add_all(
        [ended, ended_series, ongoing_series, ongoing_multiday, today_event, undated]
    )
    await db_session.flush()

    changed = await expire_agency_calendar_flags(db_session, today=today)

    assert changed == 2
    stored = {
        item.title: item
        for item in await db_session.scalars(
            select(AgencyEntry).where(AgencyEntry.agency_id == agency.id)
        )
    }
    assert stored["已結束活動"].show_on_calendar is False
    assert stored["已結束活動"].emphasis_audience == "none"
    assert stored["已結束重複活動"].show_on_calendar is False
    assert stored["已結束重複活動"].emphasis_audience == "none"
    for title in ("持續重複活動", "進行中的多日活動", "今日活動", "未定日期"):
        assert stored[title].show_on_calendar is True
        assert stored[title].emphasis_audience == "all"
