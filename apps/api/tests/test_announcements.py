"""公告系統路由測試 — 公開列表 / 管理端 CRUD / 發布狀態 / 媒體管理。"""

from __future__ import annotations

from datetime import UTC, datetime
from unittest.mock import AsyncMock

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from api.dependencies.auth import get_current_active_user, get_optional_user
from api.main import app
from api.models.announcement import Announcement, AnnouncementRead
from api.models.org import Org, Permission, Position, UserPosition
from api.models.survey import Survey, SurveyResponse, SurveyStatus
from api.models.user import User


def _override_user(user: User | None) -> None:
    """同時覆寫必登入與選填登入兩個依賴：/announcements 部分端點（如公告詳情）
    用 get_optional_user（訪客也可呼叫），與 get_current_active_user 是各自獨立的
    依賴函式，只覆寫其中一個不會影響另一個。"""

    async def override() -> User | None:
        return user

    app.dependency_overrides[get_current_active_user] = override
    app.dependency_overrides[get_optional_user] = override


async def _seed_user_with_codes(
    db: AsyncSession, email: str, codes: list[str], *, superuser: bool = False
) -> User:
    from datetime import date

    user = User(
        email=email,
        display_name="測試使用者",
        is_active=True,
        is_verified=True,
        is_superuser=superuser,
    )
    db.add(user)
    await db.flush()
    if codes:
        org = Org(name="測試組織")
        db.add(org)
        await db.flush()
        position = Position(org_id=org.id, name="測試職位")
        db.add(position)
        await db.flush()
        for code in codes:
            db.add(Permission(position_id=position.id, code=code))
        db.add(UserPosition(user_id=user.id, position_id=position.id, start_date=date.today()))
        await db.flush()
    return user


@pytest.mark.asyncio
async def test_get_active_urgent_returns_null_when_none(client: AsyncClient) -> None:
    resp = await client.get("/announcements/active-urgent")
    assert resp.status_code == 200
    assert resp.json() is None


@pytest.mark.asyncio
async def test_get_active_urgent_hides_completed_survey_for_that_user(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    author = await _seed_user_with_codes(db_session, "survey-ann-author@school.edu", [])
    viewer = await _seed_user_with_codes(db_session, "survey-ann-viewer@school.edu", [])
    other_viewer = await _seed_user_with_codes(db_session, "survey-ann-other@school.edu", [])
    org = Org(name="重要問卷公告組織")
    db_session.add(org)
    await db_session.flush()
    announcement = Announcement(
        title="問卷重要公告",
        content={},
        author_id=author.id,
        is_urgent=True,
        is_published=True,
        published_at=datetime.now(UTC),
        audience_type="all",
    )
    db_session.add(announcement)
    await db_session.flush()
    survey = Survey(
        title="重要問卷",
        org_id=org.id,
        created_by=author.id,
        status=SurveyStatus.OPEN,
        announcement_id=announcement.id,
    )
    db_session.add(survey)
    await db_session.flush()
    db_session.add(
        SurveyResponse(
            survey_id=survey.id,
            respondent_id=viewer.id,
            submitted_at=datetime.now(UTC),
        )
    )
    await db_session.flush()

    _override_user(viewer)
    hidden = await client.get("/announcements/active-urgent")
    assert hidden.status_code == 200
    assert hidden.json() is None

    _override_user(other_viewer)
    visible = await client.get("/announcements/active-urgent")
    assert visible.status_code == 200
    assert visible.json()["title"] == "問卷重要公告"


@pytest.mark.asyncio
async def test_list_announcements_only_returns_published(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    author = await _seed_user_with_codes(db_session, "ann-author@school.edu", [])
    db_session.add_all(
        [
            Announcement(
                title="已發布公告",
                content={},
                author_id=author.id,
                is_published=True,
                audience_type="all",
            ),
            Announcement(
                title="草稿公告",
                content={},
                author_id=author.id,
                is_published=False,
                audience_type="all",
            ),
        ]
    )
    await db_session.flush()

    resp = await client.get("/announcements")

    assert resp.status_code == 200
    assert [item["title"] for item in resp.json()] == ["已發布公告"]


@pytest.mark.asyncio
async def test_expired_announcement_is_hidden_publicly_but_remains_in_admin_list(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("api.routers.announcements.cache_get", AsyncMock(return_value=None))
    monkeypatch.setattr("api.routers.announcements.cache_set", AsyncMock())
    author = await _seed_user_with_codes(
        db_session, "ann-expired-author@school.edu", ["announcement:create"]
    )
    ann = Announcement(
        title="已截止公告",
        content={},
        author_id=author.id,
        is_published=True,
        published_at=datetime(2025, 1, 1, tzinfo=UTC),
        expires_at=datetime(2025, 1, 2, tzinfo=UTC),
        audience_type="all",
    )
    db_session.add(ann)
    await db_session.flush()

    public_list = await client.get("/announcements")
    public_detail = await client.get(f"/announcements/{ann.id}")

    assert public_list.status_code == 200
    assert public_list.json() == []
    assert public_detail.status_code == 404

    _override_user(author)
    admin_list = await client.get("/announcements/admin/all")
    assert admin_list.status_code == 200
    assert [item["title"] for item in admin_list.json()] == ["已截止公告"]


@pytest.mark.asyncio
async def test_list_public_announcement_includes_urgent_deadline(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("api.routers.announcements.cache_get", AsyncMock(return_value=None))
    monkeypatch.setattr("api.routers.announcements.cache_set", AsyncMock())
    author = await _seed_user_with_codes(db_session, "ann-urgent-deadline@school.edu", [])
    deadline = datetime(2025, 1, 1, tzinfo=UTC)
    db_session.add(
        Announcement(
            title="已到期的重要公告",
            content={},
            author_id=author.id,
            is_published=True,
            is_urgent=True,
            urgent_until=deadline,
            audience_type="all",
        )
    )
    await db_session.flush()

    resp = await client.get("/announcements")

    assert resp.status_code == 200
    item = resp.json()[0]
    assert item["title"] == "已到期的重要公告"
    assert datetime.fromisoformat(item["urgent_until"]) == deadline


@pytest.mark.asyncio
async def test_get_published_announcement_without_login_is_public(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    author = await _seed_user_with_codes(db_session, "ann-public-detail@school.edu", [])
    ann = Announcement(
        title="公開公告詳情",
        content={"type": "doc", "content": []},
        author_id=author.id,
        is_published=True,
        audience_type="all",
    )
    db_session.add(ann)
    await db_session.flush()

    resp = await client.get(f"/announcements/{ann.id}")

    assert resp.status_code == 200
    assert resp.json()["title"] == "公開公告詳情"


@pytest.mark.asyncio
async def test_get_published_announcement_records_authenticated_read(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    author = await _seed_user_with_codes(db_session, "ann-read-author@school.edu", [])
    ann = Announcement(
        title="閱讀紀錄公告",
        content={"type": "doc", "content": []},
        author_id=author.id,
        is_published=True,
        audience_type="all",
    )
    db_session.add(ann)
    await db_session.flush()
    _override_user(author)

    resp = await client.get(f"/announcements/{ann.id}")

    assert resp.status_code == 200
    result = await db_session.execute(
        select(AnnouncementRead).where(
            AnnouncementRead.announcement_id == ann.id,
            AnnouncementRead.user_id == author.id,
        )
    )
    assert result.scalar_one_or_none() is not None


@pytest.mark.asyncio
async def test_list_all_announcements_without_permission_returns_403(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user = await _seed_user_with_codes(db_session, "ann-no-perm@school.edu", [])
    _override_user(user)

    resp = await client.get("/announcements/admin/all")

    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_list_all_announcements_with_permission_includes_drafts(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    author = await _seed_user_with_codes(
        db_session, "ann-admin@school.edu", ["announcement:create"]
    )
    db_session.add(
        Announcement(
            title="待審草稿",
            content={},
            author_id=author.id,
            is_published=False,
            audience_type="all",
        )
    )
    await db_session.flush()
    _override_user(author)

    resp = await client.get("/announcements/admin/all")

    assert resp.status_code == 200
    assert [item["title"] for item in resp.json()] == ["待審草稿"]


@pytest.mark.asyncio
async def test_get_draft_announcement_hidden_from_stranger_returns_404(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    author = await _seed_user_with_codes(db_session, "ann-draft-author@school.edu", [])
    stranger = await _seed_user_with_codes(db_session, "ann-stranger@school.edu", [])
    ann = Announcement(
        title="他人草稿", content={}, author_id=author.id, is_published=False, audience_type="all"
    )
    db_session.add(ann)
    await db_session.flush()
    _override_user(stranger)

    resp = await client.get(f"/announcements/{ann.id}")

    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_get_draft_announcement_visible_to_author(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    author = await _seed_user_with_codes(db_session, "ann-self-author@school.edu", [])
    ann = Announcement(
        title="自己的草稿", content={}, author_id=author.id, is_published=False, audience_type="all"
    )
    db_session.add(ann)
    await db_session.flush()
    _override_user(author)

    resp = await client.get(f"/announcements/{ann.id}")

    assert resp.status_code == 200


@pytest.mark.asyncio
async def test_get_announcement_stats_without_permission_returns_403(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    author = await _seed_user_with_codes(db_session, "ann-stats-author@school.edu", [])
    stranger = await _seed_user_with_codes(db_session, "ann-stats-stranger@school.edu", [])
    ann = Announcement(
        title="統計公告", content={}, author_id=author.id, is_published=True, audience_type="all"
    )
    db_session.add(ann)
    await db_session.flush()
    _override_user(stranger)

    resp = await client.get(f"/announcements/{ann.id}/stats")

    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_create_announcement_without_permission_returns_403(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user = await _seed_user_with_codes(db_session, "ann-create-403@school.edu", [])
    _override_user(user)

    resp = await client.post("/announcements", json={"title": "新公告", "content": {}})

    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_create_announcement_succeeds(client: AsyncClient, db_session: AsyncSession) -> None:
    user = await _seed_user_with_codes(
        db_session, "ann-create-ok@school.edu", ["announcement:create"]
    )
    _override_user(user)

    resp = await client.post("/announcements", json={"title": "新公告", "content": {}})

    assert resp.status_code == 201
    assert resp.json()["title"] == "新公告"
    assert resp.json()["is_published"] is False


@pytest.mark.asyncio
async def test_create_and_update_announcement_issuer_and_dates(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user = await _seed_user_with_codes(
        db_session,
        "ann-issuer-date@school.edu",
        ["announcement:create", "announcement:edit"],
    )
    first_org = Org(name="第一公告機關")
    second_org = Org(name="第二公告機關")
    db_session.add_all([first_org, second_org])
    await db_session.flush()
    _override_user(user)
    published_at = datetime(2024, 5, 1, 9, 30, tzinfo=UTC)
    expires_at = datetime(2024, 5, 15, 18, 0, tzinfo=UTC)

    created = await client.post(
        "/announcements",
        json={
            "title": "歷史公告",
            "content": {},
            "org_id": str(first_org.id),
            "published_at": published_at.isoformat(),
            "expires_at": expires_at.isoformat(),
        },
    )

    assert created.status_code == 201
    assert created.json()["org_id"] == str(first_org.id)
    assert created.json()["org_name"] == "第一公告機關"
    assert datetime.fromisoformat(created.json()["published_at"]) == published_at
    assert datetime.fromisoformat(created.json()["expires_at"]) == expires_at

    next_published_at = datetime(2024, 4, 30, 9, 30, tzinfo=UTC)
    next_expires_at = datetime(2024, 5, 10, 18, 0, tzinfo=UTC)
    updated = await client.patch(
        f"/announcements/{created.json()['id']}",
        json={
            "org_id": str(second_org.id),
            "published_at": next_published_at.isoformat(),
            "expires_at": next_expires_at.isoformat(),
        },
    )

    assert updated.status_code == 200
    assert updated.json()["org_id"] == str(second_org.id)
    assert updated.json()["org_name"] == "第二公告機關"
    assert datetime.fromisoformat(updated.json()["published_at"]) == next_published_at
    assert datetime.fromisoformat(updated.json()["expires_at"]) == next_expires_at


@pytest.mark.asyncio
async def test_create_announcement_rejects_cutoff_before_announcement_time(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user = await _seed_user_with_codes(
        db_session, "ann-invalid-dates@school.edu", ["announcement:create"]
    )
    _override_user(user)

    resp = await client.post(
        "/announcements",
        json={
            "title": "日期不正確",
            "content": {},
            "published_at": "2025-01-02T00:00:00+00:00",
            "expires_at": "2025-01-01T00:00:00+00:00",
        },
    )

    assert resp.status_code == 422
    assert resp.json()["detail"] == "公告截止時間須晚於公告時間"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "urgent_fields",
    [
        {"is_urgent": True},
        {"show_on_every_visit": True},
        {"urgent_until": "2030-01-01T00:00:00+00:00"},
    ],
)
async def test_create_announcement_requires_urgent_permission_for_urgent_fields(
    client: AsyncClient, db_session: AsyncSession, urgent_fields: dict
) -> None:
    user = await _seed_user_with_codes(
        db_session, "ann-create-urgent-denied@school.edu", ["announcement:create"]
    )
    _override_user(user)

    resp = await client.post(
        "/announcements", json={"title": "無權重要公告", "content": {}, **urgent_fields}
    )

    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_create_announcement_with_action_link_returns_normalized_link(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user = await _seed_user_with_codes(db_session, "ann-link@school.edu", ["announcement:create"])
    _override_user(user)

    resp = await client.post(
        "/announcements",
        json={
            "title": "校商徵件",
            "content": {},
            "link_url": "  /merchandise-submissions  ",
            "link_label": " 前往投稿 ",
        },
    )

    assert resp.status_code == 201
    assert resp.json()["link_url"] == "/merchandise-submissions"
    assert resp.json()["link_label"] == "前往投稿"


@pytest.mark.asyncio
async def test_create_announcement_with_unsafe_link_returns_422(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user = await _seed_user_with_codes(
        db_session, "ann-link-invalid@school.edu", ["announcement:create"]
    )
    _override_user(user)

    resp = await client.post(
        "/announcements",
        json={"title": "不安全連結", "content": {}, "link_url": "javascript:alert(1)"},
    )

    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_update_announcement_without_permission_returns_403(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    author = await _seed_user_with_codes(db_session, "ann-update-author@school.edu", [])
    stranger = await _seed_user_with_codes(db_session, "ann-update-stranger@school.edu", [])
    ann = Announcement(
        title="待改公告", content={}, author_id=author.id, is_published=False, audience_type="all"
    )
    db_session.add(ann)
    await db_session.flush()
    _override_user(stranger)

    resp = await client.patch(f"/announcements/{ann.id}", json={"title": "偷改"})

    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_update_announcement_succeeds(client: AsyncClient, db_session: AsyncSession) -> None:
    user = await _seed_user_with_codes(
        db_session, "ann-update-ok@school.edu", ["announcement:create", "announcement:edit"]
    )
    _override_user(user)
    ann_id = (await client.post("/announcements", json={"title": "原標題2", "content": {}})).json()[
        "id"
    ]

    resp = await client.patch(f"/announcements/{ann_id}", json={"title": "更新標題"})

    assert resp.status_code == 200
    assert resp.json()["title"] == "更新標題"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "urgent_fields",
    [
        {"is_urgent": True},
        {"show_on_every_visit": True},
        {"urgent_until": "2030-01-01T00:00:00+00:00"},
    ],
)
async def test_update_announcement_requires_urgent_permission_for_changed_urgent_fields(
    client: AsyncClient, db_session: AsyncSession, urgent_fields: dict
) -> None:
    author = await _seed_user_with_codes(db_session, "ann-urgent-author@school.edu", [])
    editor = await _seed_user_with_codes(
        db_session, "ann-urgent-editor@school.edu", ["announcement:edit"]
    )
    ann = Announcement(title="普通公告", content={}, author_id=author.id, audience_type="all")
    db_session.add(ann)
    await db_session.flush()
    _override_user(editor)

    denied = await client.patch(f"/announcements/{ann.id}", json=urgent_fields)
    allowed = await client.patch(f"/announcements/{ann.id}", json={"title": "更新內容"})

    assert denied.status_code == 403
    assert allowed.status_code == 200
    assert allowed.json()["title"] == "更新內容"
    assert allowed.json()["is_urgent"] is False


@pytest.mark.asyncio
async def test_update_announcement_allows_resending_unchanged_urgent_fields(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    author = await _seed_user_with_codes(db_session, "ann-unchanged-author@school.edu", [])
    editor = await _seed_user_with_codes(
        db_session, "ann-unchanged-editor@school.edu", ["announcement:edit"]
    )
    ann = Announcement(
        title="原標題", content={}, author_id=author.id, audience_type="all", is_urgent=True
    )
    db_session.add(ann)
    await db_session.flush()
    _override_user(editor)

    resp = await client.patch(
        f"/announcements/{ann.id}",
        json={"title": "新標題", "is_urgent": True, "show_on_every_visit": False},
    )

    assert resp.status_code == 200
    assert resp.json()["title"] == "新標題"
    assert resp.json()["is_urgent"] is True


@pytest.mark.asyncio
async def test_publish_and_unpublish_announcement(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user = await _seed_user_with_codes(
        db_session,
        "ann-publish@school.edu",
        ["announcement:create", "announcement:publish"],
    )
    _override_user(user)
    ann_id = (await client.post("/announcements", json={"title": "待發布", "content": {}})).json()[
        "id"
    ]

    published = await client.post(f"/announcements/{ann_id}/publish")
    assert published.status_code == 200
    assert published.json()["is_published"] is True

    unpublished = await client.post(f"/announcements/{ann_id}/unpublish")
    assert unpublished.status_code == 200
    assert unpublished.json()["is_published"] is False


@pytest.mark.asyncio
async def test_publish_announcement_without_permission_returns_403(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    author = await _seed_user_with_codes(
        db_session, "ann-publish-403-author@school.edu", ["announcement:create"]
    )
    _override_user(author)
    ann_id = (
        await client.post("/announcements", json={"title": "無權發布", "content": {}})
    ).json()["id"]

    resp = await client.post(f"/announcements/{ann_id}/publish")

    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_set_urgent_only_changes_urgent_fields(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user = await _seed_user_with_codes(
        db_session,
        "ann-urgent@school.edu",
        ["announcement:create", "announcement:set_urgent"],
    )
    _override_user(user)
    ann_id = (
        await client.post("/announcements", json={"title": "緊急公告", "content": {}})
    ).json()["id"]

    resp = await client.patch(
        f"/announcements/{ann_id}/urgent",
        json={
            "is_urgent": True,
            "show_on_every_visit": True,
            "title": "不該生效的標題",
        },
    )

    assert resp.status_code == 200
    body = resp.json()
    assert body["is_urgent"] is True
    assert body["show_on_every_visit"] is True
    assert body["title"] == "緊急公告"


@pytest.mark.asyncio
async def test_delete_announcement_without_permission_returns_403(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    author = await _seed_user_with_codes(db_session, "ann-delete-author@school.edu", [])
    stranger = await _seed_user_with_codes(db_session, "ann-delete-stranger@school.edu", [])
    ann = Announcement(
        title="待刪公告", content={}, author_id=author.id, is_published=False, audience_type="all"
    )
    db_session.add(ann)
    await db_session.flush()
    _override_user(stranger)

    resp = await client.delete(f"/announcements/{ann.id}")

    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_delete_announcement_succeeds(client: AsyncClient, db_session: AsyncSession) -> None:
    user = await _seed_user_with_codes(
        db_session, "ann-delete-ok@school.edu", ["announcement:create", "announcement:edit"]
    )
    _override_user(user)
    ann_id = (await client.post("/announcements", json={"title": "待刪", "content": {}})).json()[
        "id"
    ]

    resp = await client.delete(f"/announcements/{ann_id}")

    assert resp.status_code == 204


@pytest.mark.asyncio
async def test_upload_media_without_permission_returns_403(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    author = await _seed_user_with_codes(
        db_session, "ann-media-author@school.edu", ["announcement:create"]
    )
    stranger = await _seed_user_with_codes(db_session, "ann-media-stranger@school.edu", [])
    ann = Announcement(
        title="媒體公告", content={}, author_id=author.id, is_published=False, audience_type="all"
    )
    db_session.add(ann)
    await db_session.flush()
    _override_user(stranger)

    resp = await client.post(
        f"/announcements/{ann.id}/media",
        files={"file": ("a.png", b"\x89PNG\r\n\x1a\n data", "image/png")},
    )

    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_upload_and_delete_media_succeeds(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    from api.services.storage import LocalStorageBackend

    user = await _seed_user_with_codes(
        db_session,
        "ann-media-ok@school.edu",
        ["announcement:create", "announcement:media_manage"],
    )
    _override_user(user)
    ann_id = (
        await client.post("/announcements", json={"title": "媒體公告2", "content": {}})
    ).json()["id"]
    monkeypatch.setattr(
        "api.routers.announcements.get_storage",
        lambda: LocalStorageBackend(base_dir=str(tmp_path)),
    )

    uploaded = await client.post(
        f"/announcements/{ann_id}/media",
        files={"file": ("photo.png", b"\x89PNG\r\n\x1a\n data", "image/png")},
    )
    assert uploaded.status_code == 201
    media_id = uploaded.json()["id"]

    deleted = await client.delete(f"/announcements/{ann_id}/media/{media_id}")
    assert deleted.status_code == 204
