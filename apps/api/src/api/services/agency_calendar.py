"""首頁行事曆：彙整機關項目、機關的 Google 日曆與公開問卷，並輸出 iCal 訂閱。"""

from __future__ import annotations

import re
import uuid
from datetime import UTC, date, datetime, timedelta
from urllib.parse import quote

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.core.clock import TAIPEI, local_today
from api.models.agency import AgencyCalendarTopic, AgencyEntry, AgencyProfile
from api.models.org import Position, UserPosition
from api.schemas.agency import CalendarEventOut
from api.services import survey as survey_svc
from api.services.agency_recurrence import monthly_occurrences
from api.services.google_calendar_feed import FeedEvent, load_feed
from api.services.org import get_org_descendant_ids

_SURVEY_LIMIT = 100


def _local_day(value: datetime) -> date:
    return value.astimezone(TAIPEI).date()


async def list_calendar_audience(db: AsyncSession, user_id: uuid.UUID) -> list[uuid.UUID]:
    """Return published agencies whose active organization hierarchy includes this user."""
    today = local_today()
    active_org_ids = set(
        (
            await db.scalars(
                select(Position.org_id)
                .join(UserPosition, UserPosition.position_id == Position.id)
                .where(
                    UserPosition.user_id == user_id,
                    UserPosition.start_date <= today,
                    or_(UserPosition.end_date.is_(None), UserPosition.end_date >= today),
                )
            )
        ).all()
    )
    if not active_org_ids:
        return []
    agencies = await db.scalars(
        select(AgencyProfile).where(
            AgencyProfile.is_published.is_(True), AgencyProfile.org_id.is_not(None)
        )
    )
    visible_ids: list[uuid.UUID] = []
    for agency in agencies:
        if agency.org_id is None:
            continue
        descendants = await get_org_descendant_ids(db, agency.org_id)
        if active_org_ids.intersection(descendants):
            visible_ids.append(agency.id)
    return visible_ids


async def _agency_entries(db: AsyncSession, start: date, end: date) -> list[CalendarEventOut]:
    rows = await db.execute(
        select(AgencyEntry, AgencyProfile, AgencyCalendarTopic)
        .join(AgencyProfile, AgencyProfile.id == AgencyEntry.agency_id)
        .outerjoin(AgencyCalendarTopic, AgencyCalendarTopic.id == AgencyEntry.topic_id)
        .where(
            AgencyEntry.show_on_calendar.is_(True),
            AgencyEntry.is_published.is_(True),
            AgencyProfile.is_published.is_(True),
            # 設為只給內部使用的主題不出現在網站行事曆
            or_(AgencyCalendarTopic.id.is_(None), AgencyCalendarTopic.is_public.is_(True)),
            or_(
                AgencyEntry.repeat_rule.is_not(None),
                func.coalesce(AgencyEntry.end_on, AgencyEntry.occurred_on) >= start,
            ),
            AgencyEntry.occurred_on <= end,
        )
    )
    events: list[CalendarEventOut] = []
    for entry, agency, topic in rows.all():
        if entry.occurred_on is None:
            continue
        length = (entry.end_on - entry.occurred_on).days if entry.end_on else 0
        window_start = date.fromordinal(max(1, start.toordinal() - length))
        days = (
            monthly_occurrences(
                entry.occurred_on, window_start, end, entry.repeat_rule, entry.repeat_until
            )
            if entry.repeat_rule
            else [entry.occurred_on]
        )
        for day in days:
            if day.isoformat() in entry.excluded_dates:
                continue
            offset = day - entry.occurred_on
            events.append(
                CalendarEventOut(
                    id=f"agency:{entry.id}:{day.isoformat()}"
                    if entry.repeat_rule
                    else f"agency:{entry.id}",
                    source="agency",
                    date=day,
                    end_date=entry.end_on + offset if entry.end_on else None,
                    starts_at=entry.starts_at + offset if entry.starts_at else None,
                    ends_at=entry.ends_at + offset if entry.ends_at else None,
                    time_slots=entry.time_slots,
                    show_in_ticker=entry.show_in_ticker,
                    emphasis_audience=entry.emphasis_audience,
                    location=entry.location,
                    title=entry.title,
                    summary=entry.summary,
                    url=f"/agencies/{quote(agency.slug)}/activities/{topic.project_id}"
                    if topic and topic.project_id
                    else f"/agencies/{quote(agency.slug)}#{entry.kind}",
                    source_name=agency.name,
                    branch=agency.branch,
                    topic_name=topic.name if topic else None,
                    related_links=topic.links if topic else [],
                    agency_id=agency.id,
                )
            )
    return events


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
            agency_id=agency.id,
            google_uid=event.ical_uid,
            google_original_start=event.original_start.isoformat()
            if event.original_start
            else None,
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
        end_date=(
            _local_day(event.end - timedelta(microseconds=1))
            if isinstance(event.end, datetime) and event.end > starts_at
            else None
        ),
        starts_at=starts_at,
        ends_at=event.end if isinstance(event.end, datetime) else None,
        title=event.title,
        summary=event.description,
        location=event.location,
        source_name=agency.name,
        branch=agency.branch,
        agency_id=agency.id,
        google_uid=event.ical_uid,
        google_original_start=event.original_start.isoformat() if event.original_start else None,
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
            if item.date <= end and (item.end_date or item.date) >= start:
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
        if event.time_slots:
            last_day = (
                event.end_date if event.end_date and event.end_date >= event.date else event.date
            )
            slot_days = (last_day - event.date).days + 1
            recurrence = f"RRULE:FREQ=DAILY;COUNT={slot_days}" if slot_days > 1 else None
            occurrences = [
                (
                    datetime.combine(event.date, slot.start_time, tzinfo=TAIPEI),
                    datetime.combine(event.date, slot.end_time, tzinfo=TAIPEI),
                    f":slot:{index + 1}" if len(event.time_slots) > 1 else "",
                    recurrence,
                )
                for index, slot in enumerate(event.time_slots)
            ]
        else:
            occurrences = [(event.starts_at, event.ends_at, "", None)]
        for starts_at, ends_at, uid_suffix, recurrence in occurrences:
            lines += [
                "BEGIN:VEVENT",
                f"UID:{_escape(event.id + uid_suffix)}@hcca",
                f"DTSTAMP:{stamp}",
            ]
            if starts_at is not None:
                lines.append(f"DTSTART:{_utc(starts_at)}")
                lines.append(f"DTEND:{_utc(ends_at or starts_at + timedelta(hours=1))}")
                if recurrence:
                    lines.append(recurrence)
            else:
                last = event.end_date or event.date
                lines.append(f"DTSTART;VALUE=DATE:{event.date:%Y%m%d}")
                lines.append(f"DTEND;VALUE=DATE:{last + timedelta(days=1):%Y%m%d}")
            lines.append(f"SUMMARY:{_escape(f'{event.source_name}｜{event.title}')}")
            description = [event.summary] if event.summary else []
            if event.topic_name:
                description.append(f"主題：{event.topic_name}")
            for link in event.related_links:
                url = (
                    link.url if link.url.startswith("http") else f"{site_url.rstrip('/')}{link.url}"
                )
                description.append(f"{link.label}：{url}")
            if description:
                lines.append(f"DESCRIPTION:{_escape(chr(10).join(description))}")
            if event.location:
                lines.append(f"LOCATION:{_escape(event.location)}")
            if event.url:
                url = event.url if event.url.startswith("http") else f"{site_url}{event.url}"
                lines.append(f"URL:{url}")
            lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return "".join(f"{part}\r\n" for line in lines for part in _fold(line))
