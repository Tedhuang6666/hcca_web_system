"""讀入機關的公開 Google 日曆（iCal），展開成首頁行事曆可用的活動。

只接受 calendar.google.com 的公開 iCal 網址，避免伺服器被拿來請求任意位址。
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import re
import warnings
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx

# python-dateutil 由 celery、boto3、pandas 帶入；用於展開 RRULE。
from dateutil.rrule import rrule, rrulestr

from api.core.cache import cache_get, cache_set
from api.core.clock import TAIPEI, local_today
from api.schemas.agency import GOOGLE_ICS_URL_PATTERN

logger = logging.getLogger(__name__)

_MAX_BYTES = 2 * 1024 * 1024
_MAX_OCCURRENCES = 500
# 過密的規則（例如每分鐘）在逐一展開時的上限，防止解析耗盡 CPU。
_MAX_ITERATIONS = 20_000
# 整份日曆的總展開次數與事件數上限，避免多個重複規則疊加耗盡 CPU。
_MAX_TOTAL_ITERATIONS = 50_000
_MAX_EVENTS = 2_000
# dateutil 只在產生候選日期時才檢查 UNTIL；永遠不符合的規則（如 2 月 30 日）會一路掃到
# 西元 9999 年。因此只展開 Google 日曆介面會產生、且一定會定期產生日期的規則形狀，
# 再以 until 截斷、限制起點回溯與規則數量來控制總工作量。
_RULE_BASE_PARTS = {"FREQ", "INTERVAL", "COUNT", "UNTIL", "WKST"}
_RULE_EXTRA_PARTS = {
    "DAILY": {"BYDAY"},
    "WEEKLY": {"BYDAY"},
    "MONTHLY": {"BYDAY", "BYMONTHDAY"},
    "YEARLY": set(),
}
_WEEKDAY = r"(MO|TU|WE|TH|FR|SA|SU)"
_MAX_RECURRING_RULES = 100
_MAX_RULE_LOOKBACK = timedelta(days=3 * 366)
_PARSE_TIMEOUT = 5.0
_CACHE_TTL = 900
_FAILURE_TTL = 300
# 快取一個較寬的區間，請求時再依查詢範圍篩選。
_WINDOW_BEFORE = timedelta(days=90)
_WINDOW_AFTER = timedelta(days=400)


@dataclass(frozen=True)
class FeedEvent:
    uid: str
    title: str
    start: date | datetime
    end: date | datetime | None
    all_day: bool
    description: str | None
    location: str | None
    ical_uid: str | None = None
    original_start: date | datetime | None = None


def _unfold(text: str) -> list[str]:
    lines: list[str] = []
    for raw in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if raw[:1] in (" ", "\t") and lines:
            lines[-1] += raw[1:]
        elif raw:
            lines.append(raw)
    return lines


def _split(line: str) -> tuple[str, dict[str, str], str]:
    head, _, value = line.partition(":")
    name, *params = head.split(";")
    parsed = {}
    for param in params:
        key, _, val = param.partition("=")
        parsed[key.upper()] = val.strip('"')
    return name.upper(), parsed, value


def _unescape(value: str) -> str:
    return (
        value.replace("\\n", "\n")
        .replace("\\N", "\n")
        .replace("\\,", ",")
        .replace("\\;", ";")
        .replace("\\\\", "\\")
    )


def _parse_dt(value: str, params: dict[str, str]) -> date | datetime:
    if params.get("VALUE") == "DATE" or len(value) == 8:
        return datetime.strptime(value, "%Y%m%d").date()
    if value.endswith("Z"):
        return datetime.strptime(value, "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)
    naive = datetime.strptime(value, "%Y%m%dT%H%M%S")
    try:
        zone = ZoneInfo(params["TZID"]) if "TZID" in params else TAIPEI
    except (ZoneInfoNotFoundError, ValueError):
        zone = TAIPEI
    return naive.replace(tzinfo=zone)


def _local_date(value: date | datetime) -> date:
    return value.astimezone(TAIPEI).date() if isinstance(value, datetime) else value


def _key(value: date | datetime) -> str:
    return value.astimezone(UTC).isoformat() if isinstance(value, datetime) else value.isoformat()


def _is_safe_rule(rule: str) -> bool:
    """只接受每個週期內必定會產生日期的規則；其他規則不展開。"""
    try:
        parts = dict(part.split("=", 1) for part in rule.upper().split(";") if part)
        freq = parts.get("FREQ", "")
        if freq not in _RULE_EXTRA_PARTS or set(parts) - _RULE_BASE_PARTS - _RULE_EXTRA_PARTS[freq]:
            return False
        interval = int(parts.get("INTERVAL", "1"))
        days = [day for day in parts.get("BYDAY", "").split(",") if day]
        if freq in ("DAILY", "WEEKLY"):
            return interval >= 1 and all(re.fullmatch(_WEEKDAY, day) for day in days)
        if freq == "YEARLY":
            return interval >= 1
        if "BYDAY" in parts and "BYMONTHDAY" in parts:
            return False
        nths = []
        for day in days:
            match = re.fullmatch(r"([+-]?[1-5])?" + _WEEKDAY, day)
            if not match:
                return False
            nths.append(abs(int(match.group(1))) if match.group(1) else 0)
        monthdays = [int(day) for day in parts.get("BYMONTHDAY", "").split(",") if day]
        if any(not 1 <= abs(day) <= 31 for day in monthdays):
            return False
        # 第 5 個星期幾、29–31 號並非每月都有；間隔 1 時每年仍有月份符合，間隔更大則可能永不符合。
        rare = any(nth == 5 for nth in nths) or any(abs(day) > 28 for day in monthdays)
        return interval == 1 or (interval >= 1 and not rare)
    except ValueError:
        return False


def _occurrences(
    start: date | datetime,
    rule: str,
    exdates: set[str],
    window_start: date,
    window_end: date,
    budget: list[int],
) -> list[date | datetime]:
    if not _is_safe_rule(rule):
        return [start]
    budget[1] -= 1
    # shortcut: 起點早於區間 3 年以上的重複活動不展開；需要更長期的例行活動時改用 rrule.between 搭配週期換算。
    if budget[1] < 0 or _local_date(start) < window_start - _MAX_RULE_LOOKBACK:
        return [start]
    all_day = not isinstance(start, datetime)
    dtstart = datetime.combine(start, datetime.min.time()) if all_day else start
    until = datetime.combine(window_end, datetime.max.time())
    if not all_day:
        until = until.replace(tzinfo=TAIPEI)
    try:
        rule_set = rrulestr(rule, dtstart=dtstart)
        if not isinstance(rule_set, rrule):
            return [start]
        with warnings.catch_warnings():
            # 同時有 COUNT 與 UNTIL 時 dateutil 只發出棄用警告，仍會在先到者停止。
            warnings.simplefilter("ignore", DeprecationWarning)
            # 保留規則原本較早的 UNTIL，只截斷超出查詢區間的部分。
            original = getattr(rule_set, "_until", None)
            rule_set = rule_set.replace(until=min(original, until) if original else until)
    except (ValueError, TypeError):
        # 無法解析的規則只保留第一次，不讓整份日曆失效。
        return [start]
    results: list[date | datetime] = []
    for iteration, occurrence in enumerate(rule_set):
        value = occurrence.date() if all_day else occurrence
        local = _local_date(value)
        budget[0] -= 1
        if (
            local > window_end
            or len(results) >= _MAX_OCCURRENCES
            or iteration >= _MAX_ITERATIONS
            or budget[0] <= 0
        ):
            break
        if local >= window_start and _key(value) not in exdates:
            results.append(value)
    return results


def parse_ics(text: str, window_start: date, window_end: date) -> list[FeedEvent]:
    """解析 iCal 並回傳區間內的活動；重複活動依 RRULE／EXDATE／RECURRENCE-ID 展開。"""
    raw_events: list[dict] = []
    current: dict | None = None
    for line in _unfold(text):
        name, params, value = _split(line)
        if name == "BEGIN" and value.upper() == "VEVENT":
            if len(raw_events) >= _MAX_EVENTS:
                break
            current = {"exdates": set()}
        elif name == "END" and value.upper() == "VEVENT" and current is not None:
            raw_events.append(current)
            current = None
        elif current is None:
            continue
        elif name in ("DTSTART", "DTEND", "RECURRENCE-ID"):
            try:
                current[name] = _parse_dt(value, params)
            except ValueError:
                current["invalid"] = True
        elif name == "EXDATE":
            for item in value.split(","):
                try:
                    current["exdates"].add(_key(_parse_dt(item, params)))
                except ValueError:
                    continue
        elif name in ("UID", "SUMMARY", "DESCRIPTION", "LOCATION", "RRULE", "STATUS"):
            current[name] = value if name in ("RRULE", "STATUS", "UID") else _unescape(value)

    # 被單獨修改或取消的單次活動，不再由主活動的 RRULE 重複產生。
    overridden = {
        (item.get("UID"), _key(item["RECURRENCE-ID"]))
        for item in raw_events
        if "RECURRENCE-ID" in item
    }
    events: list[FeedEvent] = []
    budget = [_MAX_TOTAL_ITERATIONS, _MAX_RECURRING_RULES]
    for item in raw_events:
        try:
            events.extend(_expand(item, overridden, window_start, window_end, budget))
        except (TypeError, ValueError, OverflowError, KeyError):
            # 單一格式錯誤的活動略過，不影響同一份日曆的其他活動。
            continue
        if len(events) >= _MAX_EVENTS:
            break
    events.sort(key=lambda event: _key(event.start))
    return events


def _expand(
    item: dict,
    overridden: set[tuple[str | None, str]],
    window_start: date,
    window_end: date,
    budget: list[int],
) -> list[FeedEvent]:
    start = item.get("DTSTART")
    if start is None or item.get("invalid") or item.get("STATUS", "").upper() == "CANCELLED":
        return []
    end = item.get("DTEND")
    # DTSTART 與 DTEND 型別不一致（日期對時間）時忽略結束時間。
    duration = end - start if end is not None and type(end) is type(start) else None
    uid = item.get("UID", "")
    if "RRULE" in item and "RECURRENCE-ID" not in item:
        skipped = item["exdates"] | {key for owner, key in overridden if owner == uid}
        starts = _occurrences(start, item["RRULE"], skipped, window_start, window_end, budget)
    else:
        starts = [start]
    return [
        FeedEvent(
            uid=f"{uid}:{_key(occurrence)}",
            title=item.get("SUMMARY") or "（未命名活動）",
            start=occurrence,
            end=occurrence + duration if duration is not None else None,
            all_day=not isinstance(occurrence, datetime),
            description=item.get("DESCRIPTION") or None,
            location=item.get("LOCATION") or None,
            ical_uid=uid or None,
            original_start=item.get("RECURRENCE-ID", occurrence),
        )
        for occurrence in starts
        if window_start <= _local_date(occurrence) <= window_end
    ]


def _serialize(event: FeedEvent) -> dict:
    return {
        "uid": event.uid,
        "title": event.title,
        "start": event.start.isoformat(),
        "end": event.end.isoformat() if event.end is not None else None,
        "all_day": event.all_day,
        "description": event.description,
        "location": event.location,
        "ical_uid": event.ical_uid,
        "original_start": event.original_start.isoformat() if event.original_start else None,
    }


def _deserialize(item: dict) -> FeedEvent:
    def parse(value: str | None) -> date | datetime | None:
        if value is None:
            return None
        return date.fromisoformat(value) if item["all_day"] else datetime.fromisoformat(value)

    start = parse(item["start"])
    if start is None:
        raise ValueError("日曆快取缺少開始時間")
    return FeedEvent(
        uid=item["uid"],
        title=item["title"],
        start=start,
        end=parse(item["end"]),
        all_day=item["all_day"],
        description=item["description"],
        location=item["location"],
        ical_uid=item.get("ical_uid"),
        original_start=parse(item.get("original_start")),
    )


async def _download(url: str) -> str:
    async with (
        httpx.AsyncClient(timeout=5.0, follow_redirects=False) as client,
        client.stream("GET", url) as response,
    ):
        response.raise_for_status()
        chunks: list[bytes] = []
        size = 0
        async for chunk in response.aiter_bytes():
            size += len(chunk)
            if size > _MAX_BYTES:
                raise ValueError("Google 日曆內容超過大小上限")
            chunks.append(chunk)
    return b"".join(chunks).decode("utf-8", errors="replace")


_feed_locks: defaultdict[str, asyncio.Lock] = defaultdict(asyncio.Lock)


async def _cached(key: str) -> list[FeedEvent] | None:
    cached = await cache_get(key)
    if cached is None:
        return None
    try:
        if any("ical_uid" not in item or "original_start" not in item for item in cached):
            return None
        return [_deserialize(item) for item in cached]
    except (KeyError, TypeError, ValueError):
        return []


async def load_feed(url: str) -> list[FeedEvent]:
    """讀取（含快取）一個公開 Google 日曆；失敗時回傳空清單並短暫快取，避免反覆請求。"""
    if not re.fullmatch(GOOGLE_ICS_URL_PATTERN, url):
        return []
    key = f"agency:gcal:{hashlib.sha256(url.encode()).hexdigest()}"
    cached = await _cached(key)
    if cached is not None:
        return cached
    # 同一網址快取失效時只讓一個請求下載與解析，其餘等待後讀快取。
    async with _feed_locks[key]:
        cached = await _cached(key)
        if cached is not None:
            return cached
        return await _refresh(url, key)


async def _refresh(url: str, key: str) -> list[FeedEvent]:
    today = local_today()
    try:
        text = await _download(url)
        # 解析是 CPU 工作，放到 worker thread 避免卡住 event loop；逾時後執行緒無法中止，
        # 實際工作量由 until 截斷、起點回溯與規則數量上限控制。
        events = await asyncio.wait_for(
            asyncio.to_thread(parse_ics, text, today - _WINDOW_BEFORE, today + _WINDOW_AFTER),
            timeout=_PARSE_TIMEOUT,
        )
    except (httpx.HTTPError, ValueError, RuntimeError, TimeoutError) as exc:
        logger.warning("讀取機關 Google 日曆失敗：%s", type(exc).__name__)
        await cache_set(key, [], ttl=_FAILURE_TTL)
        return []
    await cache_set(key, [_serialize(event) for event in events], ttl=_CACHE_TTL)
    return events
