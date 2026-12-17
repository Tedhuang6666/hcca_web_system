"""活動與事情工作台路由測試（apps/api/src/api/routers/projects.py）。"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select

from api.core.clock import local_today
from api.models.agency import AgencyCalendarTopic, AgencyEntry, AgencyProfile
from api.models.announcement import Announcement
from api.models.org import Org, Permission, Position, UserPosition
from api.models.shop import Order, OrderStatus, ProductCategory
from api.models.survey import Survey, SurveyResponse


async def _grant(db_session, user, code: str) -> None:
    org = Org(name=f"活動權限-{uuid.uuid4().hex[:6]}")
    db_session.add(org)
    await db_session.flush()
    position = Position(org_id=org.id, name="活動總召")
    db_session.add(position)
    await db_session.flush()
    db_session.add_all(
        [
            Permission(position_id=position.id, code=code),
            UserPosition(
                user_id=user.id,
                position_id=position.id,
                start_date=local_today() - timedelta(days=1),
            ),
        ]
    )
    await db_session.flush()


async def test_projects_require_login(client) -> None:
    assert (await client.get("/projects")).status_code == 401


async def test_member_without_permission_cannot_create(member_user, authed_client_factory) -> None:
    response = await authed_client_factory(member_user).post(
        "/projects", json={"title": "聖誕傳情", "project_type": "sale"}
    )
    assert response.status_code == 403


async def test_create_applies_template_and_reports_next_step(
    db_session, member_user, authed_client_factory
) -> None:
    await _grant(db_session, member_user, "project:manage")
    ac = authed_client_factory(member_user)

    created = await ac.post("/projects", json={"title": "儲幹招募", "project_type": "recruitment"})

    assert created.status_code == 201, created.text
    body = created.json()
    assert body["owner_id"] == str(member_user.id)
    assert [m["label"] for m in body["milestones"]][:2] == ["幹部介紹收集", "幹部介紹發布"]
    assert body["steps"][0]["action"] == "survey"
    assert body["next"]["step_label"] == "建立報名問卷"

    step_id = body["steps"][0]["id"]
    done = await ac.patch(f"/projects/{body['id']}/steps/{step_id}", json={"done": True})
    assert done.status_code == 200
    assert done.json()["next"]["step_label"] == "發布招募公告"

    listed = await ac.get("/projects")
    row = next(item for item in listed.json() if item["id"] == body["id"])
    assert (row["steps_done"], row["steps_total"]) == (1, 7)


async def test_flow_schedules_milestones_from_the_key_date(
    db_session, member_user, authed_client_factory
) -> None:
    await _grant(db_session, member_user, "project:manage")
    ac = authed_client_factory(member_user)
    flows = (await ac.get("/projects/templates")).json()
    assert {"merch", "delivery", "ticketed"} <= {flow["key"] for flow in flows}

    created = await ac.post(
        "/projects",
        json={
            "title": "聯合舞會",
            "project_type": "registration",
            "flow": "ticketed",
            "anchor_date": "2026-12-19",
        },
    )
    assert created.status_code == 201, created.text
    milestones = {m["label"]: m for m in created.json()["milestones"]}
    # 台北時間 12/19 中午，跨日的門票販售 11/2 早上到 11/11 下午
    assert milestones["活動當天"]["starts_at"].startswith("2026-12-19T04:00")
    assert milestones["門票販售"]["starts_at"].startswith("2026-11-02T00:00")
    assert milestones["門票販售"]["ends_at"].startswith("2026-11-11T09:00")

    bad = await ac.post(f"/projects/{created.json()['id']}/flow", json={"flow": "nope"})
    assert bad.status_code == 422


async def test_applying_a_flow_keeps_dates_and_replaces_empty_template_rows(
    db_session, member_user, authed_client_factory
) -> None:
    await _grant(db_session, member_user, "project:manage")
    ac = authed_client_factory(member_user)
    project = (
        await ac.post("/projects", json={"title": "校慶商品", "project_type": "sale"})
    ).json()
    dated = "2026-11-20T04:00:00Z"
    await ac.put(
        f"/projects/{project['id']}/milestones",
        json=[
            {"label": "發放", "starts_at": dated},
            {"label": "開放預購"},
            {"label": "找廠商"},
        ],
    )

    applied = await ac.post(
        f"/projects/{project['id']}/flow", json={"flow": "merch", "anchor_date": "2026-12-02"}
    )

    assert applied.status_code == 200, applied.text
    body = applied.json()
    labels = [m["label"] for m in body["milestones"]]
    assert "開放預購" not in labels  # 範本留下的空白列換成新流程
    assert "找廠商" in labels  # 使用者自訂的保留
    assert labels.count("發放") == 1
    issued = next(m for m in body["milestones"] if m["label"] == "發放")
    assert issued["starts_at"].startswith("2026-11-20T04:00")  # 已排的日期不覆寫
    assert [s["action"] for s in body["steps"]].count("survey") == 1
    assert [s["action"] for s in body["steps"]].count("link_category") == 1


async def test_other_users_cannot_open_someone_elses_project(
    db_session, member_user, make_user, authed_client_factory
) -> None:
    await _grant(db_session, member_user, "project:manage")
    created = await authed_client_factory(member_user).post(
        "/projects", json={"title": "會辦清潔", "project_type": "general"}
    )
    outsider = await make_user(email="project-outsider@school.edu")
    ac = authed_client_factory(outsider)

    assert (await ac.get(f"/projects/{created.json()['id']}")).status_code == 403
    assert all(row["id"] != created.json()["id"] for row in (await ac.get("/projects")).json())


async def test_owner_without_permission_can_work_but_not_reassign(
    db_session, admin_user, make_user, authed_client_factory
) -> None:
    owner = await make_user(email="project-owner@school.edu")
    created = await authed_client_factory(admin_user).post(
        "/projects",
        json={"title": "迎新", "project_type": "registration", "owner_id": str(owner.id)},
    )
    project_id = created.json()["id"]
    ac = authed_client_factory(owner)

    assert (
        await ac.patch(f"/projects/{project_id}", json={"location": "活動中心"})
    ).status_code == 200
    reassign = await ac.patch(f"/projects/{project_id}", json={"owner_id": str(admin_user.id)})
    assert reassign.status_code == 403


async def test_milestones_reject_inverted_ranges_and_keep_rows(
    admin_user, authed_client_factory
) -> None:
    ac = authed_client_factory(admin_user)
    project = (
        await ac.post("/projects", json={"title": "幹部會議", "project_type": "meeting"})
    ).json()

    bad = await ac.put(
        f"/projects/{project['id']}/milestones",
        json=[
            {
                "label": "開會時間",
                "starts_at": "2026-12-03T05:00:00Z",
                "ends_at": "2026-12-03T04:00:00Z",
            }
        ],
    )
    assert bad.status_code == 422

    good = await ac.put(
        f"/projects/{project['id']}/milestones",
        json=[
            {
                "id": project["milestones"][0]["id"],
                "label": "開會",
                "starts_at": "2030-12-03T04:15:00Z",
            },
            {"label": "會後聚餐"},
        ],
    )
    assert good.status_code == 200, good.text
    milestones = good.json()["milestones"]
    assert milestones[0]["id"] == project["milestones"][0]["id"]
    assert [m["label"] for m in milestones] == ["開會", "會後聚餐"]
    assert good.json()["next"]["milestone_label"] == "開會"

    repeated_bad = await ac.put(
        f"/projects/{project['id']}/milestones",
        json=[
            {
                "label": "跨日活動",
                "starts_at": "2030-12-03T08:00:00Z",
                "ends_at": "2030-12-04T07:00:00Z",
                "repeat_daily": True,
            }
        ],
    )
    assert repeated_bad.status_code == 422

    repeated = await ac.put(
        f"/projects/{project['id']}/milestones",
        json=[
            {
                "label": "跨日活動",
                "starts_at": "2030-12-03T08:00:00Z",
                "ends_at": "2030-12-04T09:00:00Z",
                "repeat_daily": True,
            }
        ],
    )
    assert repeated.status_code == 200, repeated.text
    assert repeated.json()["milestones"][0]["repeat_daily"] is True

    legacy_update = await ac.put(
        f"/projects/{project['id']}/milestones",
        json=[
            {
                "id": repeated.json()["milestones"][0]["id"],
                "label": "跨日活動更新",
                "starts_at": "2030-12-03T08:00:00Z",
                "ends_at": "2030-12-04T09:00:00Z",
            }
        ],
    )
    assert legacy_update.status_code == 200, legacy_update.text
    assert legacy_update.json()["milestones"][0]["repeat_daily"] is True


async def test_links_report_orders_and_survey_responses(
    db_session, admin_user, authed_client_factory
) -> None:
    category = ProductCategory(name="聖誕傳情", created_by=admin_user.id)
    other = ProductCategory(name="校慶商品", created_by=admin_user.id)
    org = Org(name=f"問卷組織-{uuid.uuid4().hex[:6]}")
    db_session.add(org)
    await db_session.flush()
    survey = Survey(title="聖誕傳情預購", created_by=admin_user.id, org_id=org.id)
    db_session.add_all([category, other, survey])
    await db_session.flush()
    db_session.add_all(
        [
            Order(
                serial_number="P-1",
                user_id=admin_user.id,
                category_id=category.id,
                total_price=300,
                is_paid=True,
            ),
            Order(
                serial_number="P-2", user_id=admin_user.id, category_id=category.id, total_price=200
            ),
            Order(
                serial_number="P-3",
                user_id=admin_user.id,
                category_id=category.id,
                total_price=999,
                status=OrderStatus.CANCELLED,
            ),
            Order(serial_number="P-4", user_id=admin_user.id, category_id=other.id, total_price=50),
            SurveyResponse(
                survey_id=survey.id, respondent_id=admin_user.id, submitted_at=datetime.now(UTC)
            ),
        ]
    )
    await db_session.flush()
    ac = authed_client_factory(admin_user)
    project = (
        await ac.post("/projects", json={"title": "聖誕傳情", "project_type": "sale"})
    ).json()

    await ac.post(
        f"/projects/{project['id']}/links",
        json={"target_type": "product_category", "target_id": str(category.id)},
    )
    linked = await ac.post(
        f"/projects/{project['id']}/links",
        json={"target_type": "survey", "target_id": str(survey.id)},
    )

    assert linked.status_code == 200, linked.text
    assert linked.json()["orders"] == {
        "order_count": 2,
        "total_amount": 500,
        "paid_amount": 300,
        "unpaid_count": 1,
        "unpaid_amount": 200,
        "received_amount": 300,
        "discount_amount": 0,
    }
    survey_link = next(link for link in linked.json()["links"] if link["target_type"] == "survey")
    assert survey_link["detail"] == "草稿・1 份回覆"

    second = (
        await ac.post("/projects", json={"title": "另一個活動", "project_type": "sale"})
    ).json()
    conflict = await ac.post(
        f"/projects/{second['id']}/links",
        json={"target_type": "product_category", "target_id": str(category.id)},
    )
    assert conflict.status_code == 409
    missing = await ac.post(
        f"/projects/{second['id']}/links",
        json={"target_type": "survey", "target_id": str(uuid.uuid4())},
    )
    assert missing.status_code == 404


async def test_calendar_sync_creates_then_updates_entries(
    db_session, admin_user, authed_client_factory
) -> None:
    agency = AgencyProfile(slug=f"exec-{uuid.uuid4().hex[:6]}", branch="executive", name="行政部門")
    db_session.add(agency)
    await db_session.flush()
    ac = authed_client_factory(admin_user)
    project = (
        await ac.post(
            "/projects",
            json={
                "title": "幹部會議",
                "project_type": "meeting",
                "agency_id": str(agency.id),
                "location": "會議室",
            },
        )
    ).json()
    milestone_id = project["milestones"][0]["id"]
    await ac.put(
        f"/projects/{project['id']}/milestones",
        json=[
            {
                "id": milestone_id,
                "label": "開會時間",
                "starts_at": "2030-09-03T08:00:00Z",
                "ends_at": "2030-09-04T09:00:00Z",
                "repeat_daily": True,
            }
        ],
    )

    # 存檔即自動同步，手動同步只會更新
    first = await ac.post(f"/projects/{project['id']}/calendar-sync")
    assert first.status_code == 200, first.text
    assert first.json() == {"created": 0, "updated": 1, "skipped": 0}

    await ac.put(
        f"/projects/{project['id']}/milestones",
        json=[
            {
                "id": milestone_id,
                "label": "開會時間",
                "starts_at": "2030-09-04T08:00:00Z",
                "ends_at": "2030-09-05T09:00:00Z",
                "repeat_daily": True,
            }
        ],
    )
    second = await ac.post(f"/projects/{project['id']}/calendar-sync")
    assert second.json() == {"created": 0, "updated": 1, "skipped": 0}

    detail = (await ac.get(f"/projects/{project['id']}")).json()
    entry = await db_session.get(
        AgencyEntry, uuid.UUID(detail["milestones"][0]["calendar_entry_id"])
    )
    await db_session.refresh(entry)
    assert entry.title == "開會時間"
    assert str(entry.occurred_on) == "2030-09-04"
    assert str(entry.end_on) == "2030-09-05"
    assert entry.time_slots == [{"start_time": "16:00", "end_time": "17:00"}]
    assert entry.location == "會議室"
    assert entry.is_published is True
    topic = await db_session.get(AgencyCalendarTopic, entry.topic_id)
    assert (topic.name, topic.project_id) == ("幹部會議", uuid.UUID(project["id"]))

    # 刪掉時程，行事曆上的項目也跟著移除
    entry_id = entry.id
    await ac.put(f"/projects/{project['id']}/milestones", json=[])
    db_session.expunge_all()
    assert await db_session.get(AgencyEntry, entry_id) is None


async def test_adopting_topic_entries_moves_them_into_the_schedule(
    db_session, admin_user, authed_client_factory
) -> None:
    agency = AgencyProfile(slug=f"exec-{uuid.uuid4().hex[:6]}", branch="executive", name="學生會")
    db_session.add(agency)
    await db_session.flush()
    topic = AgencyCalendarTopic(agency_id=agency.id, name="部長／長級會議")
    db_session.add(topic)
    await db_session.flush()
    at = datetime(2030, 9, 15, 4, tzinfo=UTC)
    entry = AgencyEntry(
        agency_id=agency.id,
        kind="event",
        title="第一次部長會議",
        topic_id=topic.id,
        occurred_on=at.date(),
        starts_at=at,
        ends_at=at + timedelta(hours=1),
        is_published=True,
        show_on_calendar=True,
    )
    db_session.add(entry)
    await db_session.flush()
    ac = authed_client_factory(admin_user)
    project = (
        await ac.post(
            "/projects",
            json={"title": "部長會議", "project_type": "meeting", "agency_id": str(agency.id)},
        )
    ).json()
    # 活動建立後又手動建了同名主題
    duplicate = AgencyCalendarTopic(agency_id=agency.id, name="部長會議")
    db_session.add(duplicate)
    await db_session.flush()
    second = AgencyEntry(
        agency_id=agency.id,
        kind="event",
        title="第二次部長會議",
        topic_id=duplicate.id,
        occurred_on=(at + timedelta(days=7)).date(),
        starts_at=at + timedelta(days=7),
        is_published=True,
        show_on_calendar=True,
    )
    db_session.add(second)
    await db_session.flush()
    timeline = (await ac.get(f"/projects/{project['id']}")).json()["timeline"]
    # 依序縮寫也算同一個主題，先顯示在時間線上
    assert [i["label"] for i in timeline] == ["第一次部長會議", "第二次部長會議"]

    adopted = await ac.post(f"/projects/{project['id']}/adopt-calendar")
    assert adopted.status_code == 200, adopted.text
    body = adopted.json()
    moved = next(m for m in body["milestones"] if m["label"] == "第一次部長會議")
    assert moved["calendar_entry_id"] == str(entry.id)
    assert body["timeline"] == []
    # 搬進來的項目都改掛活動自己的主題
    await db_session.refresh(second)
    assert second.topic_id == topic.id
    await db_session.refresh(topic)
    assert topic.project_id == uuid.UUID(project["id"])

    # 之後在活動改時間，原本的行事曆項目跟著改，不會重複
    later = "2030-09-16T04:00:00Z"
    await ac.put(
        f"/projects/{project['id']}/milestones",
        json=[{"id": moved["id"], "label": "第一次部長會議", "starts_at": later}],
    )
    await db_session.refresh(entry)
    assert str(entry.occurred_on) == "2030-09-16"
    count = await db_session.scalar(
        select(func.count()).select_from(AgencyEntry).where(AgencyEntry.agency_id == agency.id)
    )
    # 第二次時程沒送出，它的行事曆項目一併刪除；第一次只更新、不重複
    assert count == 1


async def test_adopt_single_calendar_entry_from_agency_page(
    db_session, admin_user, authed_client_factory
) -> None:
    agency = AgencyProfile(slug=f"event-{uuid.uuid4().hex[:6]}", branch="executive", name="學生會")
    db_session.add(agency)
    await db_session.flush()
    starts_at = datetime(2030, 9, 15, 4, tzinfo=UTC)
    entry = AgencyEntry(
        agency_id=agency.id,
        kind="event",
        title="迎新活動",
        occurred_on=starts_at.date(),
        starts_at=starts_at,
        ends_at=starts_at + timedelta(hours=2),
        location="活動中心",
    )
    db_session.add(entry)
    await db_session.flush()

    ac = authed_client_factory(admin_user)
    created = await ac.post(
        "/projects",
        json={"title": "新生迎新", "project_type": "registration", "agency_id": str(agency.id)},
    )
    assert created.status_code == 201, created.text
    project_id = created.json()["id"]

    response = await ac.post(f"/projects/{project_id}/calendar-entries/{entry.id}")
    assert response.status_code == 200, response.text
    body = response.json()
    linked_milestones = [item for item in body["milestones"] if item["calendar_entry_id"]]
    assert len(linked_milestones) == 1
    milestone = linked_milestones[0]
    assert milestone["label"] == "迎新活動"
    assert milestone["starts_at"].startswith("2030-09-15T04:00")
    assert milestone["ends_at"].startswith("2030-09-15T06:00")
    assert milestone["location"] == "活動中心"
    assert milestone["calendar_entry_id"] == str(entry.id)

    # 重複操作不會複製里程碑，且同一筆行事曆日程仍與活動連動。
    repeated = await ac.post(f"/projects/{project_id}/calendar-entries/{entry.id}")
    assert repeated.status_code == 200, repeated.text
    assert len([item for item in repeated.json()["milestones"] if item["calendar_entry_id"]]) == 1
    await db_session.refresh(entry)
    topic = await db_session.get(AgencyCalendarTopic, entry.topic_id)
    assert topic is not None and topic.project_id == uuid.UUID(project_id)


async def test_adopting_calendar_entry_requires_agency_maintenance_access(
    db_session, member_user, authed_client_factory
) -> None:
    await _grant(db_session, member_user, "project:manage")
    agency = AgencyProfile(slug=f"event-{uuid.uuid4().hex[:6]}", branch="executive", name="學生會")
    db_session.add(agency)
    await db_session.flush()
    entry = AgencyEntry(
        agency_id=agency.id,
        kind="event",
        title="未授權日程",
        occurred_on=datetime(2030, 9, 15, tzinfo=UTC).date(),
    )
    db_session.add(entry)
    await db_session.flush()

    ac = authed_client_factory(member_user)
    created = await ac.post(
        "/projects",
        json={"title": "測試活動", "project_type": "general", "agency_id": str(agency.id)},
    )
    assert created.status_code == 201, created.text
    response = await ac.post(f"/projects/{created.json()['id']}/calendar-entries/{entry.id}")
    assert response.status_code == 404
    await db_session.refresh(entry)
    assert entry.topic_id is None


async def test_calendar_sync_requires_agency_permission(
    db_session, member_user, authed_client_factory
) -> None:
    await _grant(db_session, member_user, "project:manage")
    agency = AgencyProfile(slug=f"leg-{uuid.uuid4().hex[:6]}", branch="executive", name="他機關")
    db_session.add(agency)
    await db_session.flush()
    ac = authed_client_factory(member_user)
    project = (
        await ac.post(
            "/projects",
            json={"title": "會議", "project_type": "meeting", "agency_id": str(agency.id)},
        )
    ).json()

    response = await ac.post(f"/projects/{project['id']}/calendar-sync")
    assert response.status_code == 403


async def test_budget_node_details_sum_children_from_budget_detail(monkeypatch) -> None:
    from api.services import project as project_svc

    budget_id, parent, child, grandchild = (uuid.uuid4() for _ in range(4))

    class FakeDb:
        async def get(self, _model, ident):
            return object() if ident == budget_id else None

    async def fake_detail(_db, _budget):
        def node(node_id, parent_id, allocated, used):
            return {
                "id": node_id,
                "parent_id": parent_id,
                "allocated_amount": allocated,
                "used_amount": used,
            }

        return {
            "nodes": [
                node(parent, None, 0, 0),
                node(child, parent, 3000, 1000),
                node(grandchild, child, 2000, 200),
            ]
        }

    monkeypatch.setattr(project_svc.finance_budget_svc, "budget_detail", fake_detail)

    details = await project_svc._budget_node_details(
        FakeDb(), {parent: ("聖誕傳情", budget_id), uuid.uuid4(): ("遺失", uuid.uuid4())}
    )

    assert details == {parent: "核定 NT$5,000・已用 NT$1,200"}


async def test_links_follow_each_modules_own_view_permission(
    db_session, admin_user, make_user, authed_client_factory
) -> None:
    from api.models.email_message import EmailMessage

    owner = await make_user(email="link-owner@school.edu")
    org = Org(name=f"連結權限-{uuid.uuid4().hex[:6]}")
    db_session.add(org)
    await db_session.flush()
    foreign_survey = Survey(title="他人問卷", created_by=admin_user.id, org_id=org.id)
    own_survey = Survey(title="自己的問卷", created_by=owner.id, org_id=org.id)
    foreign_mail = EmailMessage(sender_id=admin_user.id, subject="別人的信")
    own_mail = EmailMessage(sender_id=owner.id, subject="自己的信")
    category = ProductCategory(name="不能碰的分類", created_by=admin_user.id)
    db_session.add_all([foreign_survey, own_survey, foreign_mail, own_mail, category])
    await db_session.flush()
    project = (
        await authed_client_factory(admin_user).post(
            "/projects",
            json={"title": "迎新", "project_type": "registration", "owner_id": str(owner.id)},
        )
    ).json()
    ac = authed_client_factory(owner)
    url = f"/projects/{project['id']}/links"

    for target_type, target in [
        ("survey", foreign_survey),
        ("email_message", foreign_mail),
        ("product_category", category),
    ]:
        denied = await ac.post(url, json={"target_type": target_type, "target_id": str(target.id)})
        assert denied.status_code == 404, target_type
    for target_type, target in [("survey", own_survey), ("email_message", own_mail)]:
        allowed = await ac.post(url, json={"target_type": target_type, "target_id": str(target.id)})
        assert allowed.status_code == 200, allowed.text
    titles = {
        link["title"] for link in (await ac.get(f"/projects/{project['id']}")).json()["links"]
    }
    assert titles == {"自己的問卷", "自己的信"}


async def test_removed_project_releases_its_categories(
    db_session, admin_user, authed_client_factory
) -> None:
    category = ProductCategory(name="聯合舞會", created_by=admin_user.id)
    db_session.add(category)
    await db_session.flush()
    ac = authed_client_factory(admin_user)
    link = {"target_type": "product_category", "target_id": str(category.id)}
    first = (await ac.post("/projects", json={"title": "舞會", "project_type": "sale"})).json()
    second = (await ac.post("/projects", json={"title": "舞會二", "project_type": "sale"})).json()
    await ac.post(f"/projects/{first['id']}/links", json=link)

    conflict = await ac.post(f"/projects/{second['id']}/links", json=link)
    assert conflict.status_code == 409
    assert "舞會" not in conflict.json()["detail"]

    assert (await ac.delete(f"/projects/{first['id']}")).status_code == 204
    assert (await ac.post(f"/projects/{second['id']}/links", json=link)).status_code == 200


async def _school_festival_records(db_session, admin_user) -> dict:
    org = Org(name=f"校慶-{uuid.uuid4().hex[:6]}")
    agency = AgencyProfile(slug=f"fest-{uuid.uuid4().hex[:6]}", branch="executive", name="行政部門")
    db_session.add_all([org, agency])
    await db_session.flush()
    closes = datetime(2099, 9, 24, 15, 59, tzinfo=UTC)
    records = {
        "survey": Survey(
            title="第104屆校慶商品投稿票選",
            created_by=admin_user.id,
            org_id=org.id,
            closes_at=closes,
        ),
        "announcement": Announcement(
            title="校慶商品徵稿開始",
            content={},
            author_id=admin_user.id,
            is_published=True,
            published_at=datetime(2099, 7, 19, tzinfo=UTC),
        ),
        "product_category": ProductCategory(name="校慶商品", created_by=admin_user.id),
        "agency_entry": AgencyEntry(
            agency_id=agency.id,
            kind="event",
            title="校慶商品發下",
            starts_at=datetime(2099, 12, 9, 4, tzinfo=UTC),
            is_published=True,
        ),
        "unrelated": Survey(title="學生餐廳滿意度調查", created_by=admin_user.id, org_id=org.id),
    }
    db_session.add_all(records.values())
    await db_session.flush()
    return records


async def test_create_links_same_name_records_and_fills_dates(
    db_session, admin_user, authed_client_factory
) -> None:
    records = await _school_festival_records(db_session, admin_user)
    ac = authed_client_factory(admin_user)

    created = await ac.post("/projects", json={"title": "校慶商品", "project_type": "sale"})

    assert created.status_code == 201, created.text
    body = created.json()
    linked = {(link["target_type"], link["target_id"]) for link in body["links"]}
    for kind in ("survey", "announcement", "product_category", "agency_entry"):
        assert (kind, str(records[kind].id)) in linked, kind
    assert all(target != str(records["unrelated"].id) for _, target in linked)

    labels = [item["label"] for item in body["timeline"]]
    assert "第104屆校慶商品投稿票選 截止" in labels
    assert "校慶商品發下" in labels
    assert "公告：校慶商品徵稿開始" in labels

    auto = {step["action"]: step["auto_done"] for step in body["steps"]}
    assert auto["link_category"] is True
    assert auto["announcement"] is True
    assert auto["payment_reminder"] is False
    assert body["next"]["step_label"] == "催繳款項"

    again = await ac.post(f"/projects/{body['id']}/discover")
    assert again.status_code == 200
    assert len(again.json()["links"]) == len(body["links"])

    row = next(item for item in (await ac.get("/projects")).json() if item["id"] == body["id"])
    assert row["steps_done"] == 2


async def test_discover_skips_closed_modules_and_unpermitted_records(
    db_session, admin_user, member_user, authed_client_factory, monkeypatch
) -> None:
    from api.services import project as project_svc

    records = await _school_festival_records(db_session, admin_user)

    async def surveys_closed() -> set[str]:
        return {"survey"}

    monkeypatch.setattr(project_svc, "closed_modules", surveys_closed)
    await _grant(db_session, member_user, "project:manage")
    body = (
        await authed_client_factory(member_user).post(
            "/projects", json={"title": "校慶商品", "project_type": "sale"}
        )
    ).json()

    linked = {link["target_type"] for link in body["links"]}
    # 問卷模組關閉；分類需要商品權限；已發布的公告與行事曆任何人都能連
    assert linked == {"announcement", "agency_entry"}
    assert records["survey"].id not in {link["target_id"] for link in body["links"]}


async def test_manager_cannot_link_records_the_owner_cannot_see(
    db_session, admin_user, make_user, authed_client_factory
) -> None:
    records = await _school_festival_records(db_session, admin_user)
    owner = await make_user(email="festival-owner@school.edu")
    ac = authed_client_factory(admin_user)

    body = (
        await ac.post(
            "/projects",
            json={"title": "校慶商品", "project_type": "sale", "owner_id": str(owner.id)},
        )
    ).json()

    # 負責人沒有問卷與商品權限，只連得到公開的公告與行事曆
    assert {link["target_type"] for link in body["links"]} == {"announcement", "agency_entry"}
    denied = await ac.post(
        f"/projects/{body['id']}/links",
        json={"target_type": "survey", "target_id": str(records["survey"].id)},
    )
    assert denied.status_code == 404


async def test_calendar_topic_entries_fill_the_timeline_in_order(
    db_session, member_user, authed_client_factory, client
) -> None:
    await _grant(db_session, member_user, "project:manage")
    ac = authed_client_factory(member_user)
    agency = AgencyProfile(slug="exec-topic", branch="executive", name="學生會", is_published=True)
    db_session.add(agency)
    await db_session.flush()
    dance = AgencyCalendarTopic(agency_id=agency.id, name="聯合舞會")
    ministers = AgencyCalendarTopic(agency_id=agency.id, name="部長／長級會議")
    db_session.add_all([dance, ministers])
    await db_session.flush()
    base = datetime(2027, 1, 5, 4, tzinfo=UTC)
    db_session.add_all(
        [
            AgencyEntry(
                agency_id=agency.id,
                kind="event",
                title="舞會一彩",
                topic_id=dance.id,
                occurred_on=base.date(),
                starts_at=base,
                is_published=True,
                show_on_calendar=True,
            ),
            AgencyEntry(
                agency_id=agency.id,
                kind="event",
                title="門票販售",
                topic_id=dance.id,
                occurred_on=(base - timedelta(days=20)).date(),
                end_on=(base - timedelta(days=12)).date(),
                is_published=True,
                show_on_calendar=True,
            ),
            AgencyEntry(
                agency_id=agency.id,
                kind="event",
                title="舞會草稿",
                topic_id=dance.id,
                occurred_on=base.date(),
                starts_at=base,
                is_published=False,
            ),
            AgencyEntry(
                agency_id=agency.id,
                kind="event",
                title="第一次部長會議",
                topic_id=ministers.id,
                occurred_on=base.date(),
                starts_at=base,
                is_published=True,
                show_on_calendar=True,
            ),
        ]
    )
    await db_session.flush()

    dance_project = (
        await ac.post("/projects", json={"title": "聯合舞會", "project_type": "registration"})
    ).json()
    timeline = (await ac.get(f"/projects/{dance_project['id']}")).json()["timeline"]
    assert [(i["label"], i["source_type"], i["all_day"]) for i in timeline] == [
        ("門票販售", "calendar_topic", True),
        ("舞會一彩", "calendar_topic", False),
    ]

    # 名稱不同的主題在行事曆設定指定活動後也會列入
    meeting = (
        await ac.post("/projects", json={"title": "例行會報", "project_type": "meeting"})
    ).json()
    assert (await ac.get(f"/projects/{meeting['id']}")).json()["timeline"] == []
    ministers.project_id = uuid.UUID(meeting["id"])
    ministers.is_public = False
    await db_session.flush()
    timeline = (await ac.get(f"/projects/{meeting['id']}")).json()["timeline"]
    assert [i["label"] for i in timeline] == ["第一次部長會議"]

    # 只給內部用的主題不出現在網站行事曆與機關頁
    public = await client.get("/agencies/calendar?start=2027-01-01&end=2027-01-31")
    assert {e["title"] for e in public.json()} == {"舞會一彩"}
    page = await client.get("/agencies/exec-topic")
    assert "第一次部長會議" not in page.text and "舞會一彩" in page.text
    assert list(page.json()["topic_names"].values()) == ["聯合舞會"]


async def test_owners_without_agency_rights_cannot_take_over_calendar_entries(
    db_session, member_user, admin_user, authed_client_factory
) -> None:
    agency = AgencyProfile(slug=f"exec-{uuid.uuid4().hex[:6]}", branch="executive", name="學生會")
    db_session.add(agency)
    await db_session.flush()
    topic = AgencyCalendarTopic(agency_id=agency.id, name="聖誕傳情")
    db_session.add(topic)
    await db_session.flush()
    at = datetime(2030, 12, 3, 4, tzinfo=UTC)
    entry = AgencyEntry(
        agency_id=agency.id,
        kind="event",
        title="傳情投遞",
        topic_id=topic.id,
        occurred_on=at.date(),
        starts_at=at,
        is_published=True,
        show_on_calendar=True,
    )
    db_session.add(entry)
    await db_session.flush()
    project = (
        await authed_client_factory(admin_user).post(
            "/projects",
            json={"title": "聖誕傳情", "project_type": "sale", "owner_id": str(member_user.id)},
        )
    ).json()

    owner = authed_client_factory(member_user)
    adopted = (await owner.post(f"/projects/{project['id']}/adopt-calendar")).json()
    assert all(m["calendar_entry_id"] != str(entry.id) for m in adopted["milestones"])
    assert await db_session.get(AgencyEntry, entry.id) is not None
