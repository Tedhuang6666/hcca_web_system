"""自治機關行事曆的每日維護工作。"""

import asyncio
from datetime import date, timedelta

from celery import shared_task
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.core.clock import local_today
from api.core.database import task_session
from api.models.agency import AgencyEntry


async def expire_agency_calendar_flags(db: AsyncSession, *, today: date | None = None) -> int:
    """取消已結束行程的行事曆與重要標記，回傳異動筆數。"""
    current_day = today or local_today()
    result = await db.scalars(
        select(AgencyEntry)
        .where(
            AgencyEntry.occurred_on.is_not(None),
            or_(
                AgencyEntry.show_on_calendar.is_(True),
                AgencyEntry.emphasis_audience != "none",
            ),
        )
        .order_by(AgencyEntry.occurred_on, AgencyEntry.id)
    )
    changed = 0
    for entry in result.all():
        if entry.repeat_rule and entry.repeat_until is None:
            continue

        event_length = (
            max(0, (entry.end_on - entry.occurred_on).days) if entry.end_on is not None else 0
        )
        last_start = entry.repeat_until if entry.repeat_rule else entry.occurred_on
        if last_start is None or last_start + timedelta(days=event_length) >= current_day:
            continue

        entry.show_on_calendar = False
        entry.emphasis_audience = "none"
        changed += 1

    return changed


@shared_task(
    name="api.services.agency_calendar_tasks.clear_expired_calendar_markers",
    ignore_result=True,
)
def clear_expired_calendar_markers() -> int:
    async def run() -> int:
        async with task_session() as db:
            changed = await expire_agency_calendar_flags(db)
            await db.commit()
            return changed

    return asyncio.run(run())
