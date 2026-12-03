"""網站漏洞／Bug 公開回報與資訊幹部通知測試。"""

from __future__ import annotations

import uuid
from datetime import timedelta

from sqlalchemy import select

from api.core.clock import local_today
from api.models.notification import Notification
from api.models.org import Org, Permission, Position, UserPosition
from api.models.security_report import SecurityReport


async def _org_member(db_session, user, org_name: str, *codes: str) -> Org:
    org = Org(name=org_name)
    db_session.add(org)
    await db_session.flush()
    position = Position(org_id=org.id, name="資訊")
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


def _payload(**overrides):
    values = {
        "kind": "vulnerability",
        "severity": "high",
        "title": "登入頁可繞過驗證",
        "description": "在登入頁修改請求參數後可略過驗證直接進入後台。",
        "steps_to_reproduce": "1. 開啟登入頁\n2. 修改請求參數\n3. 觀察結果",
        "page_url": "https://example.test/login",
        "contact_name": "測試回報者",
        "contact_email": "reporter@example.com",
    }
    values.update(overrides)
    return values


async def test_public_submission_creates_report_and_notifies_it_cadre(
    client, db_session, make_user
) -> None:
    cadre = await make_user(email="it-cadre@school.edu", display_name="資訊幹部")
    await _org_member(db_session, cadre, "資訊部", "site:manage")

    response = await client.post("/security-reports/submit", json=_payload())

    assert response.status_code == 201
    payload = response.json()
    assert payload["reference_code"].startswith("SR-")
    assert payload["status"] == "new"
    assert payload["kind"] == "vulnerability"
    assert payload["severity"] == "high"

    report = await db_session.scalar(
        select(SecurityReport).where(SecurityReport.id == payload["id"])
    )
    assert report is not None
    assert report.contact_email == "reporter@example.com"
    assert report.reporter_user_id is None

    notification = await db_session.scalar(
        select(Notification).where(
            Notification.user_id == cadre.id,
            Notification.type == "security_report",
        )
    )
    assert notification is not None
    assert payload["reference_code"] in (notification.body or "")


async def test_department_member_without_permission_is_notified(
    client, db_session, make_user
) -> None:
    member = await make_user(email="it-member@school.edu", display_name="資訊部成員")
    await _org_member(db_session, member, "資訊部")
    outsider = await make_user(email="outsider@school.edu")

    response = await client.post("/security-reports/submit", json=_payload())

    assert response.status_code == 201
    notified_user_ids = set(
        (
            await db_session.scalars(
                select(Notification.user_id).where(Notification.type == "security_report")
            )
        ).all()
    )
    assert member.id in notified_user_ids
    assert outsider.id not in notified_user_ids


async def test_authenticated_submission_records_reporter(
    db_session, make_user, authed_client_factory
) -> None:
    reporter = await make_user(email="reporter@school.edu")
    reporter_client = authed_client_factory(reporter)

    response = await reporter_client.post("/security-reports/submit", json=_payload())

    assert response.status_code == 201
    report = await db_session.scalar(
        select(SecurityReport).where(SecurityReport.id == response.json()["id"])
    )
    assert report is not None
    assert report.reporter_user_id == reporter.id


async def test_submission_rejects_short_description(client) -> None:
    response = await client.post("/security-reports/submit", json=_payload(description="太短"))

    assert response.status_code == 422


async def test_admin_list_requires_site_manage(
    client, db_session, make_user, authed_client_factory
) -> None:
    member = await make_user(email="plain-member@school.edu")
    member_client = authed_client_factory(member)

    forbidden = await member_client.get("/security-reports/admin")
    assert forbidden.status_code == 403

    manager = await make_user(email="site-manager@school.edu")
    await _org_member(db_session, manager, "網站管理", "site:manage")
    manager_client = authed_client_factory(manager)

    allowed = await manager_client.get("/security-reports/admin")
    assert allowed.status_code == 200


async def test_manager_can_update_status_and_resolution(
    client, db_session, make_user, authed_client_factory
) -> None:
    manager = await make_user(email="site-manager@school.edu")
    await _org_member(db_session, manager, "資訊部", "site:manage")
    manager_client = authed_client_factory(manager)

    submitted = await client.post("/security-reports/submit", json=_payload())
    assert submitted.status_code == 201
    report_id = submitted.json()["id"]

    response = await manager_client.patch(
        f"/security-reports/admin/{report_id}",
        json={"status": "resolved", "resolution_note": "已修正並部署"},
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "resolved"
    assert payload["resolution_note"] == "已修正並部署"
    assert payload["resolved_at"] is not None
    assert payload["handled_by"] == str(manager.id)


async def test_manager_update_missing_report_returns_404(
    db_session, make_user, authed_client_factory
) -> None:
    manager = await make_user(email="site-manager@school.edu")
    await _org_member(db_session, manager, "資訊部", "site:manage")
    manager_client = authed_client_factory(manager)

    response = await manager_client.patch(
        f"/security-reports/admin/{uuid.uuid4()}",
        json={"status": "triaged"},
    )

    assert response.status_code == 404
