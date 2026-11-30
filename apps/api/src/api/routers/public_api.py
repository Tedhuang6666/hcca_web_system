"""Public API（外部讀取 / 開放資料）。

對應 ADR-005 規劃：第三方系統可用 ApiKey 拉取公開資料。

特性：
- 需 ApiKey 認證（X-API-Key 或 Authorization: Bearer），scope check
- 全部 GET、回應簡化版欄位
- 不洩漏 PII、不顯示草稿

scope 規範：
- read:announcements
- read:regulations
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy import desc, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.core.database import get_db
from api.dependencies.api_key_auth import require_api_scope
from api.models.announcement import Announcement
from api.models.org import Org
from api.models.regulation import Regulation
from api.services.announcement import deadline_passed

router = APIRouter(prefix="/public/v1", tags=["Public API"])

DbDep = Annotated[AsyncSession, Depends(get_db)]


class PublicAnnouncementItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    title: str
    org_id: uuid.UUID | None
    is_urgent: bool
    published_at: datetime | None
    expires_at: datetime | None
    org_name: str | None
    created_at: datetime


class PublicRegulationItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    category: str | None = None


@router.get(
    "/announcements",
    response_model=list[PublicAnnouncementItem],
)
async def list_public_announcements(
    db: DbDep,
    _key=Depends(require_api_scope("read:announcements")),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
) -> list[PublicAnnouncementItem]:
    """已發布、全站可見的公告。不含草稿、不含內文（避免大 payload）。"""
    stmt = (
        select(
            Announcement.id,
            Announcement.title,
            Announcement.org_id,
            Org.name.label("org_name"),
            Announcement.is_urgent,
            Announcement.published_at,
            Announcement.expires_at,
            Announcement.created_at,
        )
        .outerjoin(Org, Org.id == Announcement.org_id)
        .where(Announcement.is_published.is_(True))
        .where(Announcement.audience_type == "all")
        .where(or_(Announcement.expires_at.is_(None), Announcement.expires_at > datetime.now(UTC)))
        .order_by(desc(Announcement.published_at), desc(Announcement.created_at))
        .offset(offset)
        .limit(limit)
    )
    rows = (await db.execute(stmt)).all()
    return [
        PublicAnnouncementItem(
            id=row.id,
            title=row.title,
            org_id=row.org_id,
            org_name=row.org_name,
            is_urgent=row.is_urgent,
            published_at=row.published_at,
            expires_at=row.expires_at,
            created_at=row.created_at,
        )
        for row in rows
    ]


@router.get(
    "/announcements/{announcement_id}/content",
)
async def get_public_announcement_content(
    announcement_id: uuid.UUID,
    db: DbDep,
    _key=Depends(require_api_scope("read:announcements")),
) -> dict:
    """取單筆已發布公告完整內容（Tiptap JSON）。"""
    result = await db.execute(
        select(Announcement, Org.name.label("org_name"))
        .outerjoin(Org, Org.id == Announcement.org_id)
        .where(Announcement.id == announcement_id)
    )
    found = result.one_or_none()
    row, org_name = found if found is not None else (None, None)
    if (
        row is None
        or not row.is_published
        or row.audience_type != "all"
        or deadline_passed(row.expires_at)
    ):
        from fastapi import HTTPException

        raise HTTPException(404, "Not found or not public")
    return {
        "id": str(row.id),
        "title": row.title,
        "content": row.content,
        "is_urgent": row.is_urgent,
        "published_at": row.published_at.isoformat() if row.published_at else None,
        "expires_at": row.expires_at.isoformat() if row.expires_at else None,
        "org_id": str(row.org_id) if row.org_id else None,
        "org_name": org_name,
    }


@router.get(
    "/regulations",
    response_model=list[PublicRegulationItem],
)
async def list_public_regulations(
    db: DbDep,
    _key=Depends(require_api_scope("read:regulations")),
    limit: int = Query(100, ge=1, le=500),
) -> list[PublicRegulationItem]:
    """已公布、生效中的法規清單。"""
    stmt = (
        select(Regulation.id, Regulation.title.label("name"), Regulation.category)
        .where(Regulation.published_at.is_not(None))
        .where(Regulation.published_document_id.is_not(None))
        .order_by(Regulation.title)
        .limit(limit)
    )
    rows = (await db.execute(stmt)).all()
    return [PublicRegulationItem(id=row.id, name=row.name, category=row.category) for row in rows]
