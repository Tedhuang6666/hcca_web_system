"""自治機關專頁路由測試（apps/api/src/api/routers/agencies.py）。"""

from __future__ import annotations

import uuid
from datetime import timedelta

from sqlalchemy import select

from api.core.clock import local_today
from api.models.agency import AgencyEntry, AgencyProfile
from api.models.council_proposal import CouncilProposal
from api.models.judicial_petition import JudicialPetition
from api.models.org import Org, Permission, Position, UserPosition
from api.models.site import PublicOfficerProfile


async def _org_member(db_session, user, *codes: str) -> Org:
    org = Org(name=f"機關-{uuid.uuid4().hex[:6]}")
    db_session.add(org)
    await db_session.flush()
    position = Position(org_id=org.id, name="秘書")
    db_session.add(position)
    await db_session.flush()
    for code in codes:
        db_session.add(Permission(position_id=position.id, code=code))
    db_session.add(
        UserPosition(
            user_id=user.id,
            position_id=position.id,
            start_date=local_today() - timedelta(days=1),
        )
    )
    await db_session.flush()
    return org


async def _agency(db_session, org: Org | None, **overrides) -> AgencyProfile:
    values = {
        "slug": f"agency-{uuid.uuid4().hex[:6]}",
        "branch": "legislative",
        "name": "學生議會",
        "org_id": org.id if org else None,
        "is_published": True,
    }
    values.update(overrides)
    agency = AgencyProfile(**values)
    db_session.add(agency)
    await db_session.flush()
    return agency


async def test_public_lists_only_published_agencies_and_entries(client, db_session) -> None:
    agency = await _agency(db_session, None, slug="council")
    await _agency(db_session, None, slug="draft-agency", is_published=False)
    db_session.add_all(
        [
            AgencyEntry(agency_id=agency.id, kind="session", title="第一次大會", is_published=True),
            AgencyEntry(agency_id=agency.id, kind="session", title="草稿紀錄"),
        ]
    )
    await db_session.flush()

    listed = await client.get("/agencies")
    assert listed.status_code == 200
    assert [item["slug"] for item in listed.json()] == ["council"]

    page = await client.get("/agencies/council")
    assert page.status_code == 200
    assert [entry["title"] for entry in page.json()["entries"]] == ["第一次大會"]
    assert (await client.get("/agencies/draft-agency")).status_code == 404


async def test_public_members_come_from_bound_org(client, db_session, make_user) -> None:
    member = await make_user(display_name="議長")
    outsider = await make_user(display_name="路人")
    org = await _org_member(db_session, member)
    await _org_member(db_session, outsider)
    await _agency(db_session, org, slug="council")

    page = await client.get("/agencies/council")
    assert [m["display_name"] for m in page.json()["members"]] == ["議長"]


async def test_public_agency_members_omit_personal_profile_data(
    client, db_session, make_user
) -> None:
    member = await make_user(
        display_name="議長",
        email="member@example.test",
        show_email=True,
        avatar_url="https://example.test/avatar.png",
    )
    org = await _org_member(db_session, member)
    tenure = await db_session.scalar(select(UserPosition).where(UserPosition.user_id == member.id))
    assert tenure is not None
    db_session.add(
        PublicOfficerProfile(
            user_position_id=tenure.id,
            bio="個人簡介",
            public_email="profile@example.test",
            external_links={"social": "https://example.test/profile"},
        )
    )
    await _agency(db_session, org, slug="council")

    page = await client.get("/agencies/council")

    assert page.status_code == 200
    assert page.json()["members"] == [
        {
            "display_name": "議長",
            "title": "秘書",
            "org_name": org.name,
        }
    ]


async def test_legislative_tracks_accepted_proposals_without_contact(client, db_session) -> None:
    await _agency(db_session, None, slug="council")
    for status in ("submitted", "committee_review", "withdrawn"):
        db_session.add(
            CouncilProposal(
                serial_number=f"P-{status}",
                contact_email="private@example.test",
                proposer_name=f"提案人-{status}",
                title=f"議案-{status}",
                summary="摘要",
                proposal_text="內容",
                rationale="理由",
                status=status,
            )
        )
    await db_session.flush()

    body = (await client.get("/agencies/council")).json()
    assert [r["reference_no"] for r in body["linked_records"]] == ["P-committee_review"]
    assert body["linked_records"][0]["proposer_name"] == "提案人-committee_review"
    assert "private@example.test" not in str(body)


async def test_judicial_shows_only_published_decisions_without_petitioner(
    client, db_session
) -> None:
    await _agency(db_session, None, slug="judiciary", branch="judicial", name="評議委員會")
    for status in ("in_review", "published"):
        db_session.add(
            JudicialPetition(
                docket_number=f"J-{status}",
                petitioner_name="聲請人甲",
                petitioner_email="petitioner@example.test",
                petition_type="other",
                title=f"評議-{status}",
                challenged_norm="規範",
                constitutional_provisions="條文",
                petition_claim="聲明",
                facts_and_reasons="理由",
                status=status,
                decision_summary="主文",
            )
        )
    await db_session.flush()

    body = (await client.get("/agencies/judiciary")).json()
    assert [r["reference_no"] for r in body["linked_records"]] == ["J-published"]
    assert "聲請人甲" not in str(body)
    assert "petitioner@example.test" not in str(body)


async def test_manage_requires_login(client) -> None:
    assert (await client.get("/agencies/manage")).status_code == 401


async def test_org_maintainer_can_edit_own_agency_only(
    db_session, make_user, authed_client_factory
) -> None:
    user = await make_user()
    own_org = await _org_member(db_session, user, "agency:manage")
    own = await _agency(db_session, own_org, slug="own")
    other_org = Org(name="他組織")
    db_session.add(other_org)
    await db_session.flush()
    other = await _agency(db_session, other_org, slug="other")
    ac = authed_client_factory(user)

    listed = await ac.get("/agencies/manage")
    assert [item["slug"] for item in listed.json()] == ["own"]
    assert listed.json()[0]["can_admin"] is False

    updated = await ac.patch(f"/agencies/manage/{own.id}", json={"tagline": "為學生發聲"})
    assert updated.status_code == 200
    assert updated.json()["tagline"] == "為學生發聲"

    assert (
        await ac.patch(f"/agencies/manage/{other.id}", json={"tagline": "x"})
    ).status_code == 403
    created = await ac.post(
        f"/agencies/manage/{other.id}/entries", json={"kind": "session", "title": "x"}
    )
    assert created.status_code == 403
    # 維護者不能改結構欄位或建立機關
    assert (
        await ac.patch(f"/agencies/manage/{own.id}/admin", json={"org_id": str(other_org.id)})
    ).status_code == 403
    assert (
        await ac.post("/agencies/manage", json={"slug": "new", "branch": "judicial", "name": "x"})
    ).status_code == 403


async def test_member_without_permission_gets_403(
    db_session, make_user, authed_client_factory
) -> None:
    user = await make_user()
    org = await _org_member(db_session, user)
    agency = await _agency(db_session, org)
    ac = authed_client_factory(user)
    assert (await ac.get("/agencies/manage")).json() == []
    assert (await ac.get(f"/agencies/manage/{agency.id}/entries")).status_code == 403


async def test_entry_crud_and_kind_validation(db_session, make_user, authed_client_factory) -> None:
    user = await make_user()
    org = await _org_member(db_session, user, "agency:manage")
    agency = await _agency(db_session, org, branch="judicial", name="評議委員會")
    ac = authed_client_factory(user)
    base = f"/agencies/manage/{agency.id}/entries"

    wrong_kind = await ac.post(base, json={"kind": "bill", "title": "法案"})
    assert wrong_kind.status_code == 422

    bad_link = await ac.post(
        base, json={"kind": "template", "title": "範本", "link_url": "javascript:alert(1)"}
    )
    assert bad_link.status_code == 422

    created = await ac.post(
        base,
        json={
            "kind": "template",
            "title": "評議聲請書範本",
            "link_url": "https://docs.google.com/document/d/abc/edit",
        },
    )
    assert created.status_code == 201
    entry_id = created.json()["id"]

    patched = await ac.patch(f"{base}/{entry_id}", json={"is_published": True})
    assert patched.status_code == 200 and patched.json()["is_published"] is True
    assert len((await ac.get(base)).json()) == 1

    other = await _agency(db_session, org, branch="judicial")
    assert (
        await ac.patch(f"/agencies/manage/{other.id}/entries/{entry_id}", json={"title": "x"})
    ).status_code == 404

    assert (await ac.delete(f"{base}/{entry_id}")).status_code == 204
    assert (await ac.get(base)).json() == []


async def test_site_admin_can_delete_agency(db_session, make_user, authed_client_factory) -> None:
    admin = await make_user()
    await _org_member(db_session, admin, "site:manage")
    agency = await _agency(db_session, None)
    db_session.add(AgencyEntry(agency_id=agency.id, kind="session", title="紀錄"))
    await db_session.flush()
    ac = authed_client_factory(admin)
    assert (await ac.delete(f"/agencies/manage/{agency.id}")).status_code == 204
    assert (await ac.get("/agencies/manage")).json() == []


async def test_site_admin_creates_and_rebinds_agency(
    db_session, make_user, authed_client_factory
) -> None:
    admin = await make_user()
    await _org_member(db_session, admin, "site:manage")
    target = Org(name="學生代表團")
    db_session.add(target)
    await db_session.flush()
    ac = authed_client_factory(admin)

    payload = {"slug": "delegation", "branch": "delegation", "name": "學生代表團"}
    created = await ac.post("/agencies/manage", json=payload)
    assert created.status_code == 201
    agency_id = created.json()["id"]
    reserved = await ac.post("/agencies/manage", json={**payload, "slug": "manage"})
    assert reserved.status_code == 422

    missing_org = await ac.patch(
        f"/agencies/manage/{agency_id}/admin", json={"org_id": str(uuid.uuid4())}
    )
    assert missing_org.status_code == 422
    rebound = await ac.patch(f"/agencies/manage/{agency_id}/admin", json={"org_id": str(target.id)})
    assert rebound.status_code == 200 and rebound.json()["org_id"] == str(target.id)

    listed = (await ac.get("/agencies/manage")).json()
    assert listed[0]["org_name"] == "學生代表團" and listed[0]["can_admin"] is True
    # 409 會 rollback 共用的測試 session，放最後
    assert (await ac.post("/agencies/manage", json=payload)).status_code == 409


async def test_election_agency_can_publish_calendar_entries(
    client, db_session, make_user, authed_client_factory
) -> None:
    admin = await make_user()
    await _org_member(db_session, admin, "site:manage")
    ac = authed_client_factory(admin)
    created = await ac.post(
        "/agencies/manage",
        json={"slug": "election-committee", "branch": "election", "name": "選舉委員會"},
    )
    assert created.status_code == 201
    agency_id = created.json()["id"]
    assert (
        await ac.patch(f"/agencies/manage/{agency_id}", json={"is_published": True})
    ).status_code == 200
    entry = await ac.post(
        f"/agencies/manage/{agency_id}/entries",
        json={
            "kind": "event",
            "title": "投票日",
            "occurred_on": "2026-11-30",
            "show_on_calendar": True,
            "is_published": True,
        },
    )
    assert entry.status_code == 201
    public = await client.get("/agencies/election-committee")
    assert public.status_code == 200
    assert public.json()["agency"]["branch"] == "election"
    assert public.json()["entries"][0]["title"] == "投票日"
    events = await client.get(
        "/agencies/calendar", params={"start": "2026-11-01", "end": "2026-11-30"}
    )
    assert events.status_code == 200
    assert any(item["title"] == "投票日" and item["branch"] == "election" for item in events.json())


async def test_calendar_supports_timed_and_multiday_entries(
    client, db_session, make_user, authed_client_factory
) -> None:
    manager = await make_user()
    org = await _org_member(db_session, manager, "agency:manage")
    agency = await _agency(db_session, org, slug="calendar-test")
    ac = authed_client_factory(manager)
    base = f"/agencies/manage/{agency.id}/entries"
    timed = await ac.post(
        base,
        json={
            "kind": "event",
            "title": "跨夜活動",
            "occurred_on": "2026-12-01",
            "starts_at": "2026-12-01T23:00:00+08:00",
            "ends_at": "2026-12-03T00:00:00+08:00",
            "location": "禮堂",
            "show_on_calendar": True,
            "is_published": True,
        },
    )
    assert timed.status_code == 201
    assert timed.json()["end_on"] == "2026-12-02"
    entry_id = timed.json()["id"]

    multi_slot = await ac.post(
        base,
        json={
            "kind": "event",
            "title": "兩個收費時段",
            "occurred_on": "2026-12-08",
            "end_on": "2026-12-08",
            "time_slots": [
                {"start_time": "12:00", "end_time": "12:30"},
                {"start_time": "16:00", "end_time": "16:30"},
            ],
            "show_on_calendar": True,
            "show_in_ticker": False,
            "emphasis_audience": "agency_members",
            "is_published": True,
        },
    )
    assert multi_slot.status_code == 201
    assert multi_slot.json()["time_slots"] == [
        {"start_time": "12:00:00", "end_time": "12:30:00"},
        {"start_time": "16:00:00", "end_time": "16:30:00"},
    ]
    assert multi_slot.json()["starts_at"].startswith("2026-12-08T12:00:00")
    assert (await ac.get("/agencies/calendar/audience")).json() == [str(agency.id)]
    public_events = await client.get("/agencies/calendar?start=2026-12-08&end=2026-12-08")
    public_slot = next(item for item in public_events.json() if item["title"] == "兩個收費時段")
    assert public_slot["time_slots"] == multi_slot.json()["time_slots"]
    assert public_slot["show_in_ticker"] is False
    assert public_slot["emphasis_audience"] == "agency_members"

    overlap = await ac.post(
        base,
        json={
            "kind": "event",
            "title": "重疊時段",
            "occurred_on": "2026-12-08",
            "time_slots": [
                {"start_time": "12:00", "end_time": "13:00"},
                {"start_time": "12:30", "end_time": "13:30"},
            ],
        },
    )
    assert overlap.status_code == 422
    multi_day_slots = await ac.post(
        base,
        json={
            "kind": "event",
            "title": "跨日每天時段",
            "occurred_on": "2026-12-08",
            "end_on": "2026-12-09",
            "time_slots": [{"start_time": "16:00", "end_time": "17:00"}],
            "show_on_calendar": True,
            "is_published": True,
        },
    )
    assert multi_day_slots.status_code == 201
    assert multi_day_slots.json()["end_on"] == "2026-12-09"
    assert multi_day_slots.json()["starts_at"].startswith("2026-12-08T16:00:00")
    assert multi_day_slots.json()["ends_at"].startswith("2026-12-09T17:00:00")
    assert multi_day_slots.json()["time_slots"] == [
        {"start_time": "16:00:00", "end_time": "17:00:00"}
    ]
    daily_events = await client.get("/agencies/calendar?start=2026-12-09&end=2026-12-09")
    daily_event = next(item for item in daily_events.json() if item["title"] == "跨日每天時段")
    assert daily_event["date"] == "2026-12-08" and daily_event["end_date"] == "2026-12-09"
    assert daily_event["time_slots"] == multi_day_slots.json()["time_slots"]

    res = await client.get("/agencies/calendar?start=2026-12-02&end=2026-12-02")
    item = next(item for item in res.json() if item["title"] == "跨夜活動")
    assert item["date"] == "2026-12-01" and item["end_date"] == "2026-12-02"
    assert item["starts_at"] and item["ends_at"] and item["location"] == "禮堂"
    assert (
        await ac.patch(f"{base}/{entry_id}", json={"ends_at": "2026-12-01T22:00:00+08:00"})
    ).status_code == 422
    assert (await ac.patch(f"{base}/{entry_id}", json={"starts_at": None})).status_code == 422
    all_day = await ac.patch(
        f"{base}/{entry_id}",
        json={
            "starts_at": None,
            "ends_at": None,
            "occurred_on": "2026-12-04",
            "end_on": "2026-12-06",
        },
    )
    assert all_day.status_code == 200 and all_day.json()["end_on"] == "2026-12-06"
    assert (await ac.patch(f"{base}/{entry_id}", json={"end_on": "2026-12-03"})).status_code == 422
    res = await client.get("/agencies/calendar?start=2026-12-05&end=2026-12-05")
    assert any(
        item["title"] == "跨夜活動" and item["end_date"] == "2026-12-06" for item in res.json()
    )
    outsider = await make_user()
    assert (
        await authed_client_factory(outsider).patch(
            f"{base}/{entry_id}", json={"end_on": "2026-12-07"}
        )
    ).status_code == 403


async def test_calendar_audience_is_public_but_only_returns_the_viewers_memberships(
    client, db_session, make_user, authed_client_factory
) -> None:
    member = await make_user()
    outsider = await make_user()
    org = await _org_member(db_session, member)
    await _org_member(db_session, outsider)
    agency = await _agency(db_session, org)

    assert (await client.get("/agencies/calendar/audience")).json() == []
    assert (await authed_client_factory(member).get("/agencies/calendar/audience")).json() == [
        str(agency.id)
    ]
    assert (await authed_client_factory(outsider).get("/agencies/calendar/audience")).json() == []


async def test_calendar_topics_share_links_and_enforce_agency_scope(
    client, db_session, make_user, authed_client_factory
) -> None:
    manager = await make_user()
    org = await _org_member(db_session, manager, "agency:manage")
    agency = await _agency(db_session, org, slug="christmas")
    other = await _agency(db_session, None, slug="other-calendar")
    ac = authed_client_factory(manager)
    topics_url = f"/agencies/manage/{agency.id}/calendar-topics"
    body = {
        "name": "聖誕傳情",
        "links": [
            {"label": "加購公告", "url": "/announcements/notice"},
            {"label": "販售", "url": "/shop/christmas"},
        ],
    }
    created = await ac.post(topics_url, json=body)
    assert created.status_code == 201
    topic_id = created.json()["id"]
    for title, day in (("開始販售", "2026-12-01"), ("現場加購", "2026-12-02")):
        response = await ac.post(
            f"/agencies/manage/{agency.id}/entries",
            json={
                "kind": "event",
                "title": title,
                "occurred_on": day,
                "topic_id": topic_id,
                "show_on_calendar": True,
                "is_published": True,
            },
        )
        assert response.status_code == 201
    result = await client.get("/agencies/calendar?start=2026-12-01&end=2026-12-31")
    events = [event for event in result.json() if event["topic_name"] == "聖誕傳情"]
    assert len(events) == 2
    assert events[0]["related_links"] == body["links"] == events[1]["related_links"]
    from api.schemas.agency import CalendarEventOut
    from api.services.agency_calendar import render_ics

    ics = render_ics(
        [CalendarEventOut.model_validate(events[0])],
        site_url="https://example.test",
        name="校園日程",
    )
    assert "https://example.test/announcements/notice" in ics.replace("\r\n ", "")
    assert (
        await ac.post(
            topics_url, json={"name": "bad", "links": [{"label": "bad", "url": "//evil.test"}]}
        )
    ).status_code == 422
    from api.models.project import Project

    project = Project(title="傳情", project_type="sale", owner_id=manager.id)
    others = Project(title="別人的活動", project_type="sale")
    db_session.add_all([project, others])
    await db_session.flush()
    # 沒有活動管理權限時，不能對應到別人負責的活動
    foreign = await ac.put(f"{topics_url}/{topic_id}", json={**body, "project_id": str(others.id)})
    assert foreign.status_code == 422
    mapped = await ac.put(f"{topics_url}/{topic_id}", json={**body, "project_id": str(project.id)})
    assert mapped.status_code == 200 and mapped.json()["project_id"] == str(project.id)
    missing = await ac.put(
        f"{topics_url}/{topic_id}", json={**body, "project_id": str(uuid.uuid4())}
    )
    assert missing.status_code == 422
    outsider = await make_user()
    assert (await authed_client_factory(outsider).get(topics_url)).status_code == 403
    admin = await make_user(is_superuser=True)
    denied = await authed_client_factory(admin).post(
        f"/agencies/manage/{other.id}/entries",
        json={
            "kind": "event",
            "title": "跨機關",
            "topic_id": topic_id,
        },
    )
    assert denied.status_code == 404


async def test_monthly_calendar_series_allows_one_occurrence_to_move(
    client, db_session, make_user, authed_client_factory
) -> None:
    manager = await make_user()
    org = await _org_member(db_session, manager, "agency:manage")
    agency = await _agency(db_session, org, slug="meeting-series")
    ac = authed_client_factory(manager)
    base = f"/agencies/manage/{agency.id}/entries"
    created = await ac.post(
        base,
        json={
            "kind": "event",
            "title": "每月幹會",
            "occurred_on": "2027-01-04",
            "starts_at": "2027-01-04T12:00:00+08:00",
            "ends_at": "2027-01-04T13:00:00+08:00",
            "repeat_rule": "monthly_weekday",
            "repeat_until": "2027-04-30",
            "is_published": True,
            "show_on_calendar": True,
        },
    )
    assert created.status_code == 201
    entry_id = created.json()["id"]
    feb = await client.get("/agencies/calendar?start=2027-02-01&end=2027-02-28")
    assert [item["date"] for item in feb.json() if item["title"] == "每月幹會"] == ["2027-02-01"]
    changed = await ac.post(
        f"{base}/{entry_id}/occurrences/2027-02-01",
        json={
            "title": "二月幹會改期",
            "occurred_on": "2027-02-02",
            "starts_at": "2027-02-02T12:00:00+08:00",
            "ends_at": "2027-02-02T13:00:00+08:00",
        },
    )
    assert changed.status_code == 201
    assert changed.json()["parent_entry_id"] == entry_id
    feb = await client.get("/agencies/calendar?start=2027-02-01&end=2027-02-28")
    assert [(item["date"], item["title"]) for item in feb.json() if "幹會" in item["title"]] == [
        ("2027-02-02", "二月幹會改期")
    ]
    march = await client.get("/agencies/calendar?start=2027-03-01&end=2027-03-31")
    assert [item["date"] for item in march.json() if item["title"] == "每月幹會"] == ["2027-03-01"]
    assert (await ac.post(f"{base}/{entry_id}/occurrences/2027-02-01", json={})).status_code == 409
    assert (await ac.post(f"{base}/{entry_id}/occurrences/2027-03-02", json={})).status_code == 422
    outsider = await make_user()
    assert (
        await authed_client_factory(outsider).post(
            f"{base}/{entry_id}/occurrences/2027-03-01", json={}
        )
    ).status_code == 403


async def test_google_calendar_edit_requires_both_agency_and_google_authorization(
    db_session, make_user, authed_client_factory
) -> None:
    manager = await make_user()
    org = await _org_member(db_session, manager, "agency:manage")
    agency = await _agency(db_session, org)
    body = {
        "uid": "event@example.test",
        "original_start": "2026-12-01",
        "current_date": "2026-12-01",
        "etag": '"v1"',
        "date": "2026-12-02",
        "title": "活動",
    }
    route = f"/agencies/manage/{agency.id}/google-calendar/event"
    assert (await authed_client_factory(manager).post(route, json=body)).status_code == 409
    outsider = await make_user()
    assert (await authed_client_factory(outsider).post(route, json=body)).status_code == 403


async def test_google_calendar_updates_only_matching_occurrence_with_etag(
    db_session, make_user, monkeypatch
) -> None:
    from datetime import UTC, date, datetime
    from unittest.mock import AsyncMock

    import httpx
    from cryptography.fernet import Fernet

    from api.core import field_crypto
    from api.core.config import settings
    from api.models.agency import UserGoogleCalendarConfig
    from api.schemas.agency import GoogleCalendarEventUpdate
    from api.services import google_calendar_edit

    monkeypatch.setattr(settings, "FIELD_ENCRYPTION_KEYS", [Fernet.generate_key().decode()])
    field_crypto.reset_cipher_cache()
    user = await make_user()
    agency = await _agency(
        db_session,
        None,
        google_calendar_ics_url="https://calendar.google.com/calendar/ical/team%40example.test/public/basic.ics",
    )
    config = UserGoogleCalendarConfig(
        user_id=user.id,
        authorized_email="calendar@example.test",
        token_expiry=datetime(2099, 1, 1, tzinfo=UTC),
    )
    config.access_token = "test-access"
    config.refresh_token = "test-refresh"
    db_session.add(config)
    await db_session.flush()
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.method == "GET":
            return httpx.Response(
                200,
                json={
                    "items": [
                        {
                            "id": "instance-1",
                            "iCalUID": "abc@example.test",
                            "etag": '"version-1"',
                            "originalStartTime": {"date": "2026-12-01"},
                            "start": {"date": "2026-12-01"},
                            "end": {"date": "2026-12-02"},
                            "summary": "原本活動",
                        }
                    ]
                },
            )
        return httpx.Response(200, json={})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        google_calendar_edit.httpx,
        "AsyncClient",
        lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw),
    )
    monkeypatch.setattr(google_calendar_edit, "cache_invalidate", AsyncMock())
    payload = GoogleCalendarEventUpdate(
        uid="abc@example.test",
        original_start="2026-12-01",
        current_date=date(2026, 12, 1),
        etag='"version-1"',
        date=date(2026, 12, 2),
        end_date=date(2026, 12, 3),
        title="改期活動",
    )
    try:
        latest = await google_calendar_edit.read_occurrence(db_session, agency, config, payload)
        assert latest.etag == '"version-1"' and latest.title == "原本活動"
        seen.clear()
        await google_calendar_edit.update_occurrence(db_session, agency, config, payload)
        assert len(seen) == 2 and seen[1].method == "PATCH"
        assert seen[1].url.path.endswith("/events/instance-1")
        assert seen[1].headers["If-Match"] == '"version-1"'
        import json

        patch_body = json.loads(seen[1].content)
        assert patch_body["start"]["date"] == "2026-12-02"
        assert patch_body["end"]["date"] == "2026-12-04"
        import pytest

        seen.clear()
        with pytest.raises(google_calendar_edit.CalendarEditError) as exc:
            await google_calendar_edit.update_occurrence(
                db_session, agency, config, payload.model_copy(update={"etag": '"old"'})
            )
        assert exc.value.status == 409
        assert [request.method for request in seen] == ["GET"]
    finally:
        field_crypto.reset_cipher_cache()


async def test_google_calendar_oauth_encrypts_tokens_and_binds_session(
    client, db_session, make_user, authed_client_factory, monkeypatch
) -> None:
    from datetime import UTC, datetime, timedelta
    from unittest.mock import AsyncMock, patch

    from cryptography.fernet import Fernet
    from fastapi.responses import RedirectResponse

    from api.core import field_crypto
    from api.core.config import settings
    from api.models.agency import UserGoogleCalendarConfig

    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "test-client")
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_SECRET", "test-client-secret")
    monkeypatch.setattr(settings, "FIELD_ENCRYPTION_KEYS", [Fernet.generate_key().decode()])
    field_crypto.reset_cipher_cache()
    assert (await client.get("/agencies/google-calendar/status")).status_code == 401
    user = await make_user()
    ac = authed_client_factory(user)
    fake_redirect = RedirectResponse("https://accounts.google.com/test")
    try:
        with patch(
            "api.core.oauth.google_calendar.authorize_redirect",
            AsyncMock(return_value=fake_redirect),
        ):
            assert (
                await ac.get("/agencies/google-calendar/authorize", follow_redirects=False)
            ).status_code in (302, 307)
        token = {
            "access_token": "access-test",
            "refresh_token": "refresh-test",
            "expires_at": (datetime.now(UTC) + timedelta(hours=1)).timestamp(),
            "userinfo": {"email": "calendar@example.test"},
        }
        with patch(
            "api.core.oauth.google_calendar.authorize_access_token", AsyncMock(return_value=token)
        ):
            result = await ac.get("/agencies/google-calendar/callback", follow_redirects=False)
        assert "google_calendar=connected" in result.headers["location"]
        config = await db_session.get(UserGoogleCalendarConfig, user.id)
        assert config is not None and config.access_token_enc != "access-test"
        assert config.refresh_token_enc != "refresh-test"
        assert (await ac.get("/agencies/google-calendar/status")).json() == {
            "connected": True,
            "email": "calendar@example.test",
        }
        assert (await ac.delete("/agencies/google-calendar/connection")).status_code == 204
        assert (await ac.get("/agencies/google-calendar/status")).json()["connected"] is False
    finally:
        field_crypto.reset_cipher_cache()


async def test_public_proposal_detail_hides_contact_and_unaccepted(client, db_session) -> None:
    proposals = {}
    for status in ("council_review", "submitted", "withdrawn"):
        proposal = CouncilProposal(
            serial_number=f"D-{status}",
            submitter_id=None,
            contact_name="聯絡人",
            contact_email="private@example.test",
            proposer_name="吳承恩",
            co_sponsors="黃郁庭、李宜蓁",
            title="〈社團經費補助辦法〉修正案",
            summary="提高補助上限",
            proposal_text="第三條修正為……",
            rationale="物價上漲",
            status=status,
        )
        db_session.add(proposal)
        proposals[status] = proposal
    await db_session.flush()

    resp = await client.get(f"/agencies/council-proposals/{proposals['council_review'].id}")
    assert resp.status_code == 200
    body = resp.json()
    assert body["proposer_name"] == "吳承恩"
    assert body["co_sponsors"] == "黃郁庭、李宜蓁"
    assert body["proposal_text"] == "第三條修正為……"
    assert "contact_email" not in body and "contact_name" not in body
    assert "private@example.test" not in resp.text

    for status in ("submitted", "withdrawn"):
        hidden = await client.get(f"/agencies/council-proposals/{proposals[status].id}")
        assert hidden.status_code == 404
    assert (await client.get(f"/agencies/council-proposals/{uuid.uuid4()}")).status_code == 404


async def test_calendar_merges_visible_sources_and_validates_range(
    client, db_session, make_user, monkeypatch
) -> None:
    from datetime import UTC, date, datetime

    from api.models.survey import Survey, SurveyStatus
    from api.services import agency_calendar
    from api.services.google_calendar_feed import FeedEvent

    agency = await _agency(
        db_session,
        None,
        slug="council",
        google_calendar_ics_url=(
            "https://calendar.google.com/calendar/ical/council%40example.org/public/basic.ics"
        ),
    )
    hidden = await _agency(db_session, None, slug="hidden", is_published=False)
    day = date(2026, 12, 7)
    db_session.add_all(
        [
            AgencyEntry(
                agency_id=agency.id,
                kind="session",
                title="常會",
                occurred_on=day,
                show_on_calendar=True,
                is_published=True,
            ),
            AgencyEntry(
                agency_id=agency.id,
                kind="session",
                title="未勾行事曆",
                occurred_on=day,
                is_published=True,
            ),
            AgencyEntry(
                agency_id=agency.id,
                kind="session",
                title="未公開",
                occurred_on=day,
                show_on_calendar=True,
            ),
            AgencyEntry(
                agency_id=hidden.id,
                kind="session",
                title="未公開機關",
                occurred_on=day,
                show_on_calendar=True,
                is_published=True,
            ),
        ]
    )
    owner = await make_user()
    survey_org = Org(name="問卷單位")
    db_session.add(survey_org)
    await db_session.flush()
    db_session.add_all(
        [
            Survey(
                title="校園滿意度",
                created_by=owner.id,
                org_id=survey_org.id,
                status=SurveyStatus.OPEN,
                is_public=True,
                is_listed=True,
                closes_at=datetime(2026, 12, 10, 4, tzinfo=UTC),
            ),
            Survey(
                title="未公開問卷",
                created_by=owner.id,
                org_id=survey_org.id,
                status=SurveyStatus.OPEN,
                is_public=False,
                closes_at=datetime(2026, 12, 10, 4, tzinfo=UTC),
            ),
        ]
    )
    await db_session.flush()

    async def fake_feed(url: str) -> list[FeedEvent]:
        return [
            FeedEvent(
                uid="g1",
                title="議長選舉說明會",
                start=datetime(2026, 12, 3, 11, tzinfo=UTC),
                end=datetime(2026, 12, 3, 12, tzinfo=UTC),
                all_day=False,
                description=None,
                location="禮堂",
            ),
        ]

    monkeypatch.setattr(agency_calendar, "load_feed", fake_feed)

    resp = await client.get("/agencies/calendar?start=2026-12-01&end=2026-12-31")
    assert resp.status_code == 200
    events = resp.json()
    assert [(e["source"], e["title"]) for e in events] == [
        ("google", "議長選舉說明會"),
        ("agency", "常會"),
        ("survey", "校園滿意度　截止填答"),
    ]
    assert events[0]["date"] == "2026-12-03" and events[0]["location"] == "禮堂"
    assert events[1]["url"] == "/agencies/council#session"

    too_long = await client.get("/agencies/calendar?start=2026-01-01&end=2026-12-31")
    assert too_long.status_code == 422
    reversed_range = await client.get("/agencies/calendar?start=2026-12-31&end=2026-12-01")
    assert reversed_range.status_code == 422


async def test_calendar_ics_feed_is_valid_ical(client, db_session) -> None:
    from datetime import timedelta

    from api.core.clock import local_today

    agency = await _agency(db_session, None, slug="council")
    today = local_today()
    db_session.add(
        AgencyEntry(
            agency_id=agency.id,
            kind="event",
            title="社團博覽會, 第一天",
            occurred_on=today,
            show_on_calendar=True,
            is_published=True,
        )
    )
    db_session.add(
        AgencyEntry(
            agency_id=agency.id,
            kind="event",
            title="兩個時段",
            occurred_on=today,
            time_slots=[
                {"start_time": "12:00", "end_time": "12:30"},
                {"start_time": "16:00", "end_time": "16:30"},
            ],
            show_on_calendar=True,
            is_published=True,
        )
    )
    db_session.add(
        AgencyEntry(
            agency_id=agency.id,
            kind="event",
            title="兩天每天一個時段",
            occurred_on=today,
            end_on=today + timedelta(days=1),
            time_slots=[{"start_time": "17:00", "end_time": "18:00"}],
            show_on_calendar=True,
            is_published=True,
        )
    )
    await db_session.flush()

    resp = await client.get("/agencies/calendar.ics")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/calendar")
    body = resp.text
    assert body.startswith("BEGIN:VCALENDAR\r\n") and body.endswith("END:VCALENDAR\r\n")
    assert f"DTSTART;VALUE=DATE:{today:%Y%m%d}" in body
    assert "社團博覽會\\, 第一天" in body
    assert body.count("SUMMARY:學生議會｜兩個時段") == 2
    assert f"DTSTART:{today:%Y%m%d}T040000Z" in body
    assert f"DTSTART:{today:%Y%m%d}T080000Z" in body
    assert "SUMMARY:學生議會｜兩天每天一個時段" in body
    assert f"DTSTART:{today:%Y%m%d}T090000Z" in body
    assert f"DTEND:{today:%Y%m%d}T100000Z" in body
    assert "RRULE:FREQ=DAILY;COUNT=2" in body
    assert all(len(line.encode()) <= 75 for line in body.split("\r\n"))


def test_ics_escape_blocks_injected_properties() -> None:
    from api.services.agency_calendar import _escape

    escaped = _escape("標題\rDTSTART:19700101\nX-EVIL:1\x00\x1b")
    assert "\r" not in escaped and "\n" not in escaped and "\x00" not in escaped
    assert escaped == "標題\\nDTSTART:19700101\\nX-EVIL:1"


async def test_maintainer_google_calendar_url_must_be_public_google_ical(
    db_session, make_user, authed_client_factory
) -> None:
    user = await make_user()
    org = await _org_member(db_session, user, "agency:manage")
    agency = await _agency(db_session, org)
    ac = authed_client_factory(user)
    url = f"/agencies/manage/{agency.id}"

    good = "https://calendar.google.com/calendar/ical/council%40example.org/public/basic.ics"
    ok = await ac.patch(url, json={"google_calendar_ics_url": good})
    assert ok.status_code == 200 and ok.json()["google_calendar_ics_url"] == good

    for bad in (
        "http://169.254.169.254/latest/meta-data",
        "https://calendar.google.com.evil.example/calendar/ical/x/public/basic.ics",
        "https://calendar.google.com/calendar/ical/x/private-0123abcd/basic.ics",
    ):
        assert (await ac.patch(url, json={"google_calendar_ics_url": bad})).status_code == 422

    cleared = await ac.patch(url, json={"google_calendar_ics_url": None})
    assert cleared.status_code == 200 and cleared.json()["google_calendar_ics_url"] is None
