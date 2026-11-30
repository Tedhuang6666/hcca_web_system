"""Public API route tests."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from api.models.announcement import Announcement
from api.models.org import Org
from api.models.user import User
from api.services import api_key as api_key_svc


async def _create_announcement_key(db: AsyncSession, owner: User, *, scope: str) -> str:
    _row, raw = await api_key_svc.create_api_key(
        db,
        owner_user_id=owner.id,
        name="Public API test",
        scopes=[scope],
        rate_limit_per_minute=30,
        expires_at=None,
    )
    return raw


async def test_announcement_content_includes_joined_org_name(
    client: AsyncClient,
    db_session: AsyncSession,
    admin_user: User,
) -> None:
    org = Org(name=f"公開 API 測試 {uuid.uuid4()}")
    db_session.add(org)
    await db_session.flush()

    announcement = Announcement(
        title="公開公告",
        content={"type": "doc", "content": []},
        is_published=True,
        published_at=datetime.now(UTC),
        org_id=org.id,
        author_id=admin_user.id,
        audience_type="all",
    )
    db_session.add(announcement)
    raw_key = await _create_announcement_key(db_session, admin_user, scope="read:announcements")
    await db_session.commit()

    response = await client.get(
        f"/public/v1/announcements/{announcement.id}/content",
        headers={"X-API-Key": raw_key},
    )

    assert response.status_code == 200
    assert response.json()["org_name"] == org.name
    assert response.json()["content"] == announcement.content


async def test_announcement_content_hides_unpublished_items(
    client: AsyncClient,
    db_session: AsyncSession,
    admin_user: User,
) -> None:
    announcement = Announcement(
        title="草稿公告",
        content={"type": "doc", "content": []},
        is_published=False,
        author_id=admin_user.id,
        audience_type="all",
    )
    db_session.add(announcement)
    raw_key = await _create_announcement_key(db_session, admin_user, scope="read:announcements")
    await db_session.commit()

    response = await client.get(
        f"/public/v1/announcements/{announcement.id}/content",
        headers={"X-API-Key": raw_key},
    )

    assert response.status_code == 404


async def test_announcement_content_requires_api_key(client: AsyncClient) -> None:
    response = await client.get(f"/public/v1/announcements/{uuid.uuid4()}/content")

    assert response.status_code == 401
