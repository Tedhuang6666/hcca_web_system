"""機關 Google 日曆（iCal）解析與讀取測試。"""

from __future__ import annotations

import time
from datetime import UTC, date, datetime, timedelta

import httpx

from api.core.clock import TAIPEI
from api.services import google_calendar_feed as feed

PUBLIC_URL = "https://calendar.google.com/calendar/ical/council%40example.org/public/basic.ics"

SAMPLE = "\r\n".join(
    [
        "BEGIN:VCALENDAR",
        "BEGIN:VEVENT",
        "UID:allday",
        "DTSTART;VALUE=DATE:20261205",
        "DTEND;VALUE=DATE:20261207",
        "SUMMARY:校慶\\, 園遊會",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "UID:timed",
        "DTSTART;TZID=Asia/Taipei:20261203T190000",
        "DTEND;TZID=Asia/Taipei:20261203T210000",
        "SUMMARY:第 5 屆第 4 次",
        "  常會",
        "LOCATION:學生活動中心",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "UID:weekly",
        "DTSTART:20261201T100000Z",
        "DTEND:20261201T110000Z",
        "RRULE:FREQ=WEEKLY;COUNT=4",
        "EXDATE:20261208T100000Z",
        "SUMMARY:幹部會議",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "UID:weekly",
        "RECURRENCE-ID:20261215T100000Z",
        "DTSTART:20261215T120000Z",
        "DTEND:20261215T130000Z",
        "SUMMARY:幹部會議（改時間）",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "UID:weekly",
        "RECURRENCE-ID:20261222T100000Z",
        "DTSTART:20261222T100000Z",
        "STATUS:CANCELLED",
        "SUMMARY:幹部會議",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "UID:outside",
        "DTSTART;VALUE=DATE:20270301",
        "SUMMARY:區間外",
        "END:VEVENT",
        "END:VCALENDAR",
    ]
)


def _parse(text: str = SAMPLE):
    return feed.parse_ics(text, date(2026, 12, 1), date(2026, 12, 31))


def test_parses_all_day_timed_folded_and_escaped_events() -> None:
    events = {
        event.uid.split(":")[0]: event
        for event in _parse()
        if event.uid.startswith(("allday", "timed"))
    }
    allday = events["allday"]
    assert allday.all_day and allday.start == date(2026, 12, 5) and allday.end == date(2026, 12, 7)
    assert allday.title == "校慶, 園遊會"
    timed = events["timed"]
    assert timed.title == "第 5 屆第 4 次 常會"
    assert timed.start == datetime(2026, 12, 3, 19, tzinfo=TAIPEI)
    assert timed.location == "學生活動中心"


def test_expands_recurrence_with_exdate_override_and_cancellation() -> None:
    weekly = [event for event in _parse() if event.uid.startswith("weekly")]
    overridden = next(event for event in weekly if "改時間" in event.title)
    assert overridden.ical_uid == "weekly"
    assert overridden.original_start == datetime(2026, 12, 15, 10, tzinfo=UTC)
    assert (
        feed._deserialize(feed._serialize(overridden)).original_start == overridden.original_start
    )
    starts = [event.start.astimezone(UTC) for event in weekly]
    assert starts == [
        datetime(2026, 12, 1, 10, tzinfo=UTC),
        datetime(2026, 12, 15, 12, tzinfo=UTC),
    ]
    assert weekly[1].title == "幹部會議（改時間）"
    assert all(event.end - event.start == timedelta(hours=1) for event in weekly)


def test_excludes_events_outside_window() -> None:
    assert all(event.title != "區間外" for event in _parse())


def test_long_running_and_dense_rules_stay_bounded() -> None:
    daily = "\r\n".join(
        [
            "BEGIN:VEVENT",
            "UID:daily",
            "DTSTART;VALUE=DATE:20250101",
            "RRULE:FREQ=DAILY",
            "SUMMARY:每日",
            "END:VEVENT",
        ]
    )
    days = [event.start for event in _parse(daily)]
    assert days[0] == date(2026, 12, 1) and days[-1] == date(2026, 12, 31)

    minutely = "\r\n".join(
        [
            "BEGIN:VEVENT",
            "UID:dense",
            "DTSTART:20000101T000000Z",
            "RRULE:FREQ=MINUTELY",
            "SUMMARY:過密",
            "END:VEVENT",
        ]
    )
    started = time.monotonic()
    assert _parse(minutely) == []
    assert time.monotonic() - started < 5


async def test_load_feed_rejects_non_google_urls_without_network(monkeypatch) -> None:
    async def fail(url: str) -> str:
        raise AssertionError(f"不應請求 {url}")

    monkeypatch.setattr(feed, "_download", fail)
    for url in (
        "https://evil.example/calendar/ical/x/public/basic.ics",
        "http://calendar.google.com/calendar/ical/x/public/basic.ics",
        "https://calendar.google.com/calendar/ical/x/private-abc123/basic.ics",
        "https://calendar.google.com.evil.example/calendar/ical/x/public/basic.ics",
    ):
        assert await feed.load_feed(url) == []


async def test_load_feed_caches_results_and_tolerates_failures(monkeypatch) -> None:
    store: dict[str, object] = {}

    async def cache_get(key: str):
        return store.get(key)

    async def cache_set(key: str, value, ttl: int = 60) -> None:
        store[key] = value

    calls = 0

    async def download(url: str) -> str:
        nonlocal calls
        calls += 1
        return SAMPLE.replace("2026", str(feed.local_today().year))

    monkeypatch.setattr(feed, "cache_get", cache_get)
    monkeypatch.setattr(feed, "cache_set", cache_set)
    monkeypatch.setattr(feed, "_download", download)
    first = await feed.load_feed(PUBLIC_URL)
    second = await feed.load_feed(PUBLIC_URL)
    assert calls == 1 and first and [e.uid for e in first] == [e.uid for e in second]

    store.clear()

    async def broken(url: str) -> str:
        raise httpx.ConnectError("down")

    monkeypatch.setattr(feed, "_download", broken)
    assert await feed.load_feed(PUBLIC_URL) == []
    assert list(store.values()) == [[]]


def _vevents(*events: str) -> str:
    return "\r\n".join(["BEGIN:VCALENDAR", *events, "END:VCALENDAR"])


def test_dense_rules_are_not_expanded_and_total_work_is_bounded() -> None:
    hourly = _vevents(
        "BEGIN:VEVENT\r\nUID:h\r\nDTSTART:20261201T000000Z\r\nRRULE:FREQ=HOURLY\r\n"
        "SUMMARY:每小時\r\nEND:VEVENT"
    )
    assert [event.title for event in _parse(hourly)] == ["每小時"]

    many = _vevents(
        *(
            f"BEGIN:VEVENT\r\nUID:d{i}\r\nDTSTART;VALUE=DATE:19000101\r\nRRULE:FREQ=DAILY\r\n"
            f"SUMMARY:舊規則 {i}\r\nEND:VEVENT"
            for i in range(200)
        )
    )
    started = time.monotonic()
    _parse(many)
    assert time.monotonic() - started < 5


def test_malformed_event_is_skipped_without_breaking_feed() -> None:
    text = _vevents(
        "BEGIN:VEVENT\r\nUID:mixed\r\nDTSTART;VALUE=DATE:20261210\r\n"
        "DTEND:20261210T120000Z\r\nSUMMARY:型別混用\r\nEND:VEVENT",
        "BEGIN:VEVENT\r\nUID:ok\r\nDTSTART;VALUE=DATE:20261211\r\nSUMMARY:正常\r\nEND:VEVENT",
    )
    events = {event.title: event for event in _parse(text)}
    assert events["型別混用"].end is None
    assert "正常" in events


async def test_load_feed_contains_unexpected_parser_errors(monkeypatch) -> None:
    store: dict[str, object] = {}

    async def cache_get(key: str):
        return store.get(key)

    async def cache_set(key: str, value, ttl: int = 60) -> None:
        store[key] = value

    async def download(url: str) -> str:
        return SAMPLE

    def explode(*args):
        raise RuntimeError("unexpected")

    monkeypatch.setattr(feed, "cache_get", cache_get)
    monkeypatch.setattr(feed, "cache_set", cache_set)
    monkeypatch.setattr(feed, "_download", download)
    monkeypatch.setattr(feed, "parse_ics", explode)
    assert await feed.load_feed(PUBLIC_URL) == []
    assert list(store.values()) == [[]]


def test_impossible_rules_and_original_until_are_bounded() -> None:
    impossible = _vevents(
        *(
            f"BEGIN:VEVENT\r\nUID:never{i}\r\nDTSTART;VALUE=DATE:20250101\r\n"
            "RRULE:FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30\r\nSUMMARY:不存在的日期\r\nEND:VEVENT"
            for i in range(150)
        )
    )
    started = time.monotonic()
    assert _parse(impossible) == []
    assert time.monotonic() - started < 3

    ended = _vevents(
        "BEGIN:VEVENT\r\nUID:ended\r\nDTSTART;VALUE=DATE:20261201\r\n"
        "RRULE:FREQ=DAILY;UNTIL=20261203\r\nSUMMARY:三天\r\nEND:VEVENT"
    )
    assert [event.start for event in _parse(ended)] == [
        date(2026, 12, 1),
        date(2026, 12, 2),
        date(2026, 12, 3),
    ]


async def test_concurrent_cache_misses_download_once(monkeypatch) -> None:
    import asyncio

    store: dict[str, object] = {}
    calls = 0

    async def cache_get(key: str):
        return store.get(key)

    async def cache_set(key: str, value, ttl: int = 60) -> None:
        store[key] = value

    async def download(url: str) -> str:
        nonlocal calls
        calls += 1
        await asyncio.sleep(0.05)
        return SAMPLE

    monkeypatch.setattr(feed, "cache_get", cache_get)
    monkeypatch.setattr(feed, "cache_set", cache_set)
    monkeypatch.setattr(feed, "_download", download)
    await asyncio.gather(*(feed.load_feed(PUBLIC_URL) for _ in range(5)))
    assert calls == 1


def test_google_style_rules_expand_and_unsupported_shapes_do_not() -> None:
    rules = {
        "weekly": "FREQ=WEEKLY;BYDAY=MO,WE",
        "second_tuesday": "FREQ=MONTHLY;BYDAY=2TU",
        "last_friday": "FREQ=MONTHLY;BYDAY=-1FR",
        "day_31": "FREQ=MONTHLY;BYMONTHDAY=31",
        "yearly": "FREQ=YEARLY",
    }
    for name, rule in rules.items():
        assert feed._is_safe_rule(rule), name
    for rule in (
        "FREQ=HOURLY",
        "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30",
        "FREQ=MONTHLY;INTERVAL=12;BYMONTHDAY=31",
        "FREQ=MONTHLY;BYDAY=6MO",
        "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30",
        "FREQ=WEEKLY;BYSETPOS=1",
        "garbage",
    ):
        assert not feed._is_safe_rule(rule), rule

    text = _vevents(
        "BEGIN:VEVENT\r\nUID:tue\r\nDTSTART;TZID=Asia/Taipei:20261110T190000\r\n"
        "RRULE:FREQ=MONTHLY;BYDAY=2TU\r\nSUMMARY:例會\r\nEND:VEVENT"
    )
    assert [event.start.date() for event in _parse(text)] == [date(2026, 12, 8)]
