"""Edit a single Google Calendar occurrence using a user's explicit OAuth grant."""

from __future__ import annotations

import hashlib
import re
from datetime import UTC, date, datetime, time, timedelta
from urllib.parse import quote, unquote, urlsplit

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from api.core.cache import cache_invalidate
from api.core.clock import TAIPEI
from api.core.config import settings
from api.models.agency import AgencyProfile, UserGoogleCalendarConfig
from api.schemas.agency import (
    GOOGLE_ICS_URL_PATTERN,
    GoogleCalendarEventOut,
    GoogleCalendarEventReference,
    GoogleCalendarEventUpdate,
)
from api.services.agency import normalize_calendar_range

_API = "https://www.googleapis.com/calendar/v3"
_TOKEN = "https://oauth2.googleapis.com/token"


class CalendarEditError(Exception):
    def __init__(self, status: int, message: str) -> None:
        self.status = status
        super().__init__(message)


def calendar_id(url: str | None) -> str:
    if not url or not re.fullmatch(GOOGLE_ICS_URL_PATTERN, url):
        raise CalendarEditError(422, "此機關尚未設定公開 Google 日曆")
    return unquote(urlsplit(url).path.split("/")[3])


def _same_start(expected: str, actual: dict) -> bool:
    if not isinstance(actual, dict):
        return False
    value = actual.get("dateTime") or actual.get("date")
    if not isinstance(value, str):
        return False
    try:
        if len(expected) == 10:
            return date.fromisoformat(expected) == date.fromisoformat(value)
        left = datetime.fromisoformat(expected.replace("Z", "+00:00"))
        right = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return bool(left.tzinfo and right.tzinfo and left.astimezone(UTC) == right.astimezone(UTC))
    except ValueError:
        return False


async def _token(
    client: httpx.AsyncClient,
    db: AsyncSession,
    config: UserGoogleCalendarConfig,
    *,
    force: bool = False,
) -> str:
    token = config.access_token
    if (
        token
        and not force
        and config.token_expiry
        and config.token_expiry > datetime.now(UTC) + timedelta(seconds=60)
    ):
        return token
    refresh = config.refresh_token
    if not refresh:
        raise CalendarEditError(409, "請重新連結 Google 日曆")
    try:
        response = await client.post(
            _TOKEN,
            data={
                "grant_type": "refresh_token",
                "refresh_token": refresh,
                "client_id": settings.GOOGLE_CLIENT_ID,
                "client_secret": settings.GOOGLE_CLIENT_SECRET,
            },
        )
        if response.status_code != 200:
            raise CalendarEditError(409, "Google 授權已失效，請重新連結")
        payload = response.json()
        token = payload.get("access_token")
        if not isinstance(token, str) or not token:
            raise CalendarEditError(502, "Google 未提供有效的授權結果")
        config.access_token = token
        config.token_expiry = datetime.now(UTC) + timedelta(
            seconds=int(payload.get("expires_in", 3600))
        )
        await db.flush()
        return token
    except (httpx.HTTPError, ValueError, TypeError) as exc:
        raise CalendarEditError(502, "無法連線 Google 日曆，請稍後再試") from exc


async def _find_event(
    client: httpx.AsyncClient,
    db: AsyncSession,
    agency: AgencyProfile,
    config: UserGoogleCalendarConfig,
    data: GoogleCalendarEventReference,
) -> tuple[str, str, dict]:
    cal_id = calendar_id(agency.google_calendar_ics_url)
    endpoint = f"{_API}/calendars/{quote(cal_id, safe='')}/events"
    try:
        start = datetime.combine(data.current_date, time.min, tzinfo=TAIPEI) - timedelta(days=1)
        end = start + timedelta(days=3)
    except OverflowError as exc:
        raise CalendarEditError(422, "日程日期超出可處理範圍") from exc
    params = {
        "iCalUID": data.uid,
        "singleEvents": "true",
        "timeMin": start.isoformat(),
        "timeMax": end.isoformat(),
        "maxResults": 100,
    }
    token = await _token(client, db, config)
    response = await client.get(
        endpoint, params=params, headers={"Authorization": f"Bearer {token}"}
    )
    if response.status_code == 401:
        token = await _token(client, db, config, force=True)
        response = await client.get(
            endpoint, params=params, headers={"Authorization": f"Bearer {token}"}
        )
    if response.status_code in (401, 403):
        raise CalendarEditError(403, "Google 帳號沒有此日曆的編輯權限，或授權已失效")
    if response.status_code != 200:
        raise CalendarEditError(502, "無法取得 Google 日程，請稍後再試")
    try:
        result = response.json()
    except ValueError as exc:
        raise CalendarEditError(502, "Google 日曆回傳格式不正確") from exc
    if not isinstance(result, dict) or not isinstance(result.get("items", []), list):
        raise CalendarEditError(502, "Google 日曆回傳格式不正確")
    if result.get("nextPageToken"):
        raise CalendarEditError(409, "日程數量過多，無法安全確認這筆活動")
    candidates = [
        item
        for item in result.get("items", [])
        if isinstance(item, dict)
        and item.get("iCalUID") == data.uid
        and _same_start(
            data.original_start, item.get("originalStartTime") or item.get("start") or {}
        )
    ]
    if len(candidates) != 1 or not candidates[0].get("id") or not candidates[0].get("etag"):
        raise CalendarEditError(409, "日程已變更或無法唯一識別，請重新整理")
    return endpoint, token, candidates[0]


async def read_occurrence(
    db: AsyncSession,
    agency: AgencyProfile,
    config: UserGoogleCalendarConfig,
    data: GoogleCalendarEventReference,
) -> GoogleCalendarEventOut:
    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
            _, _, item = await _find_event(client, db, agency, config, data)
        start, end = item["start"], item["end"]
        if "dateTime" in start:
            starts_at = datetime.fromisoformat(start["dateTime"].replace("Z", "+00:00"))
            ends_at = datetime.fromisoformat(end["dateTime"].replace("Z", "+00:00"))
            if not starts_at.tzinfo or not ends_at.tzinfo:
                raise ValueError("missing timezone")
            start_day = starts_at.astimezone(TAIPEI).date()
            end_day = (ends_at - timedelta(microseconds=1)).astimezone(TAIPEI).date()
        else:
            start_day = date.fromisoformat(start["date"])
            end_day = date.fromisoformat(end["date"]) - timedelta(days=1)
            starts_at = ends_at = None
        return GoogleCalendarEventOut(
            etag=item["etag"],
            title=item.get("summary") or "（未命名活動）",
            date=start_day,
            end_date=end_day,
            starts_at=starts_at,
            ends_at=ends_at,
            summary=item.get("description"),
            location=item.get("location"),
        )
    except httpx.HTTPError as exc:
        raise CalendarEditError(502, "無法連線 Google 日曆，請稍後再試") from exc
    except (KeyError, TypeError, ValueError, OverflowError) as exc:
        raise CalendarEditError(502, "Google 日程時間格式不正確") from exc


async def update_occurrence(
    db: AsyncSession,
    agency: AgencyProfile,
    config: UserGoogleCalendarConfig,
    data: GoogleCalendarEventUpdate,
) -> None:
    values = {
        "occurred_on": data.date,
        "end_on": data.end_date,
        "starts_at": data.starts_at,
        "ends_at": data.ends_at,
    }
    try:
        normalize_calendar_range(values)
    except ValueError as exc:
        raise CalendarEditError(422, str(exc)) from exc
    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
            endpoint, token, item = await _find_event(client, db, agency, config, data)
            if item["etag"] != data.etag:
                raise CalendarEditError(409, "Google 日程已被其他人修改，請重新整理")
            if data.starts_at and data.ends_at:
                start_value, end_value = (
                    {"dateTime": data.starts_at.isoformat()},
                    {"dateTime": data.ends_at.isoformat()},
                )
            else:
                start_value = {"date": data.date.isoformat()}
                try:
                    end_value = {
                        "date": ((data.end_date or data.date) + timedelta(days=1)).isoformat()
                    }
                except OverflowError as exc:
                    raise CalendarEditError(422, "日程日期超出可處理範圍") from exc
            body = {
                "summary": data.title,
                "description": data.summary or "",
                "location": data.location or "",
                "start": start_value,
                "end": end_value,
            }
            updated = await client.patch(
                f"{endpoint}/{quote(str(item['id']), safe='')}",
                json=body,
                headers={"Authorization": f"Bearer {token}", "If-Match": str(item["etag"])},
            )
            if updated.status_code in (409, 412):
                raise CalendarEditError(409, "Google 日程已被其他人修改，請重新整理")
            if updated.status_code in (401, 403):
                raise CalendarEditError(403, "Google 帳號沒有此日曆的編輯權限")
            if updated.status_code != 200:
                raise CalendarEditError(502, "Google 日程儲存失敗，請稍後再試")
    except httpx.HTTPError as exc:
        raise CalendarEditError(502, "無法連線 Google 日曆，請稍後再試") from exc
    if agency.google_calendar_ics_url:
        key = hashlib.sha256(agency.google_calendar_ics_url.encode()).hexdigest()
        await cache_invalidate(f"agency:gcal:{key}")
