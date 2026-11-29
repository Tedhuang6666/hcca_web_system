"""首頁行事曆：彙整機關項目、機關的 Google 日曆與公開問卷，並輸出 iCal 訂閱。"""

from __future__ import annotations

import re
from datetime import UTC, date, datetime, timedelta
from urllib.parse import quote

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from api.core.clock import TAIPEI
from api.models.agency import AgencyEntry, AgencyProfile
from api.schemas.agency import CalendarEventOut
from api.services import survey as survey_svc
from api.services.google_calendar_feed import FeedEvent, load_feed

_SURVEY_LIMIT = 100


def _local_day(value: datetime) -> date:
    return value.astimezone(TAIPEI).date()


async def _agency_entries(db: AsyncSession, start: date, end: date) -> list[CalendarEventOut]:
    rows = await db.execute(
        select(AgencyEntry, AgencyProfile)
        .join(AgencyProfile, AgencyProfile.id == AgencyEntry.agency_id)
        .where(
            AgencyEntry.show_on_calendar.is_(True),
            AgencyEntry.is_published.is_(True),
            AgencyProfile.is_published.is_(True),
            AgencyEntry.occurred_on >= start,
            AgencyEntry.occurred_on <= end,
        )
    )
    return [
        CalendarEventOut(
            id=f"agency:{entry.id}",
            source="agency",
            date=entry.occurred_on,
            title=entry.title,
            summary=entry.summary,
            url=f"/agencies/{quote(agency.slug)}#{entry.kind}",
            source_name=agency.name,
            branch=agency.branch,
        )
        for entry, agency in rows.all()
    ]


def _feed_event(agency: AgencyProfile, event: FeedEvent) -> CalendarEventOut:
    if event.all_day:
        # iCal 全天活動的 DTEND 為「隔天」，顯示時換成最後一天。
        start_date = (
            event.start.astimezone(TAIPEI).date()
            if isinstance(event.start, datetime)
            else event.start
        )
        end_date = (
            (event.end.astimezone(TAIPEI).date() if isinstance(event.end, datetime) else event.end)
            - timedelta(days=1)
            if event.end is not None
            else None
        )
        return CalendarEventOut(
            id=f"google:{agency.slug}:{event.uid}",
            source="google",
            date=start_date,
            end_date=end_date if end_date and end_date > start_date else None,
            title=event.title,
            summary=event.description,
            location=event.location,
            source_name=agency.name,
            branch=agency.branch,
        )
    starts_at = (
        event.start
        if isinstance(event.start, datetime)
        else datetime.combine(event.start, datetime.min.time(), tzinfo=TAIPEI)
    )
    return CalendarEventOut(
        id=f"google:{agency.slug}:{event.uid}",
        source="google",
        date=_local_day(starts_at),
        starts_at=starts_at,
        ends_at=event.end if isinstance(event.end, datetime) else None,
        title=event.title,
        summary=event.description,
        location=event.location,
        source_name=agency.name,
        branch=agency.branch,
    )


async def _google_events(db: AsyncSession, start: date, end: date) -> list[CalendarEventOut]:
    agencies = await db.scalars(
        select(AgencyProfile).where(
            AgencyProfile.is_published.is_(True),
            AgencyProfile.google_calendar_ics_url.is_not(None),
        )
    )
    events: list[CalendarEventOut] = []
    for agency in agencies.all():
        for event in await load_feed(agency.google_calendar_ics_url or ""):
            item = _feed_event(agency, event)
            if start <= item.date <= end:
                events.append(item)
    return events


async def _survey_events(db: AsyncSession, start: date, end: date) -> list[CalendarEventOut]:
    # 與公開問卷列表相同的可見條件：公開、列出、無年級限制、開放或已截止。
    surveys = await survey_svc.list_surveys(db, public_only=True, limit=_SURVEY_LIMIT)
    events: list[CalendarEventOut] = []
    for survey in surveys:
        url = f"/surveys/{quote(survey.title)}"
        for moment, label in ((survey.opens_at, "開放填答"), (survey.closes_at, "截止填答")):
            if moment is None or not start <= _local_day(moment) <= end:
                continue
            events.append(
                CalendarEventOut(
                    id=f"survey:{survey.id}:{label}",
                    source="survey",
                    date=_local_day(moment),
                    starts_at=moment,
                    title=f"{survey.title}　{label}",
                    url=url,
                    source_name="問卷",
                )
            )
    return events


async def list_calendar(db: AsyncSession, start: date, end: date) -> list[CalendarEventOut]:
    events = [
        *await _agency_entries(db, start, end),
        *await _google_events(db, start, end),
        *await _survey_events(db, start, end),
    ]
    events.sort(
        key=lambda event: (
            event.date,
            event.starts_at is not None,
            event.starts_at or datetime.min.replace(tzinfo=UTC),
            event.title,
        )
    )
    return events


# ── iCal 訂閱 ────────────────────────────────────────────────────────────────


_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


def _escape(value: str) -> str:
    # 先統一換行並移除控制字元，避免標題等內容插入額外的 iCal 欄位。
    value = _CONTROL_CHARS.sub("", value.replace("\r\n", "\n").replace("\r", "\n"))
    return value.replace("\\", "\\\\").replace(";", r"\;").replace(",", "\\,").replace("\n", "\\n")


def _fold(line: str) -> list[str]:
    """RFC 5545：每行不超過 75 位元組，續行以空白開頭。"""
    parts: list[str] = []
    current = ""
    for char in line:
        limit = 75 if not parts else 74
        if len((current + char).encode()) > limit:
            parts.append(current)
            current = char
        else:
            current += char
    parts.append(current)
    return [parts[0], *(f" {part}" for part in parts[1:])]


def _utc(value: datetime) -> str:
    return value.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")


def render_ics(events: list[CalendarEventOut], *, site_url: str, name: str) -> str:
    stamp = _utc(datetime.now(UTC))
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//HCCA//Agency Calendar//ZH-TW",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:{_escape(name)}",
        "X-WR-TIMEZONE:Asia/Taipei",
    ]
    for event in events:
        lines += ["BEGIN:VEVENT", f"UID:{_escape(event.id)}@hcca", f"DTSTAMP:{stamp}"]
        if event.starts_at is not None:
            lines.append(f"DTSTART:{_utc(event.starts_at)}")
            ends_at = event.ends_at or event.starts_at + timedelta(hours=1)
            lines.append(f"DTEND:{_utc(ends_at)}")
        else:
            last = event.end_date or event.date
            lines.append(f"DTSTART;VALUE=DATE:{event.date:%Y%m%d}")
            lines.append(f"DTEND;VALUE=DATE:{last + timedelta(days=1):%Y%m%d}")
        lines.append(f"SUMMARY:{_escape(f'{event.source_name}｜{event.title}')}")
        if event.summary:
            lines.append(f"DESCRIPTION:{_escape(event.summary)}")
        if event.location:
            lines.append(f"LOCATION:{_escape(event.location)}")
        if event.url:
            url = event.url if event.url.startswith("http") else f"{site_url}{event.url}"
            lines.append(f"URL:{url}")
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return "".join(f"{part}\r\n" for line in lines for part in _fold(line))
