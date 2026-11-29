"""公告系統路由 - /announcements"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from api.core.cache import cache_get, cache_invalidate, cache_invalidate_dashboard, cache_set
from api.core.database import get_db
from api.core.permission_codes import PermissionCode
from api.dependencies.auth import get_current_active_user, get_optional_user
from api.models.user import User
from api.schemas.announcement import (
    AnnouncementAudienceRef,
    AnnouncementCreate,
    AnnouncementListItem,
    AnnouncementMediaOut,
    AnnouncementOut,
    AnnouncementStatsOut,
    AnnouncementUpdate,
)
from api.services import announcement as ann_svc
from api.services import audit as audit_svc
from api.services.discord_bot import emit_announcement_notice
from api.services.permission import get_user_permission_codes
from api.services.realtime_events import broadcast_public_urgent_changed
from api.services.storage import get_storage

router = APIRouter(prefix="/announcements", tags=["公告系統"])

DbDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_active_user)]
OptionalUser = Annotated[User | None, Depends(get_optional_user)]

_PUBLIC_ACTIVE_URGENT_CACHE_KEY = "announcement:active-urgent:public:v1"
_PUBLIC_ACTIVE_URGENT_CACHE_TTL_SECONDS = 10
_PUBLIC_ANNOUNCEMENT_LIST_CACHE_TTL_SECONDS = 30


def _public_announcement_list_cache_key(
    org_id: uuid.UUID | None,
    skip: int,
    limit: int,
) -> str:
    return f"announcement:public-list:v1:{org_id or 'all'}:{skip}:{limit}"


# 持有任一公告管理權限者可檢視所有公告（不受對象限制）
_MANAGE_CODES = frozenset(
    str(code)
    for code in (
        PermissionCode.ANNOUNCEMENT_CREATE,
        PermissionCode.ANNOUNCEMENT_EDIT,
        PermissionCode.ANNOUNCEMENT_PUBLISH,
        PermissionCode.ANNOUNCEMENT_SET_URGENT,
        PermissionCode.ANNOUNCEMENT_MEDIA_MANAGE,
        PermissionCode.ANNOUNCEMENT_PUBLIC_LIST,
        PermissionCode.ANNOUNCEMENT_PUBLIC_DETAIL,
        PermissionCode.ANNOUNCEMENT_PUBLIC_LAYOUT,
        PermissionCode.ADMIN_ALL,
    )
)


async def _viewer_scope(db: AsyncSession, user: User | None) -> ann_svc.ViewerScope:
    """組裝檢視者的公告可見範圍。"""
    return await ann_svc.get_viewer_scope(db, user)


async def _can_manage(db: AsyncSession, user: User | None) -> bool:
    if user is None:
        return False
    if user.is_superuser:
        return True
    codes = await get_user_permission_codes(db, user.id)
    return bool(codes & _MANAGE_CODES)


async def _has_permission(db: AsyncSession, user: User, code: PermissionCode) -> bool:
    if user.is_superuser:
        return True
    codes = await get_user_permission_codes(db, user.id)
    return str(code) in codes or str(PermissionCode.ADMIN_ALL) in codes


async def _require_announcement_action(
    db: AsyncSession,
    user: User,
    code: PermissionCode,
) -> None:
    if await _has_permission(db, user, code):
        return
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=f"需要權限：{code}")


def _enrich(ann: object, storage_url_fn: object = None) -> AnnouncementOut:
    """ORM → schema，補充 author_name、media URL 與公告對象明細。"""
    out = AnnouncementOut.model_validate(ann)
    author = getattr(ann, "author", None)
    if author:
        out.author_name = getattr(author, "display_name", "")
    org = getattr(ann, "org", None)
    out.org_name = getattr(org, "name", None)
    for m, media_orm in zip(out.media, getattr(ann, "media", []), strict=False):
        m.url = f"/uploads/{media_orm.storage_key}"
    out.audience_orgs = [
        AnnouncementAudienceRef(id=o.id, name=o.name) for o in getattr(ann, "audience_orgs", [])
    ]
    out.audience_members = [
        AnnouncementAudienceRef(id=u.id, name=u.display_name)
        for u in getattr(ann, "audience_users", [])
    ]
    return out


# ── 公開端點（無需登入） ───────────────────────────────────────────────────────


@router.get(
    "/active-urgent", response_model=AnnouncementOut | None, summary="取得目前有效的重要公告"
)
async def get_active_urgent(db: DbDep, viewer: OptionalUser) -> AnnouncementOut | None:
    """回傳目前有效且檢視者可見的重要公告（首頁 Popup 使用）；無則回傳 null。"""
    if viewer is None:
        cached = await cache_get(_PUBLIC_ACTIVE_URGENT_CACHE_KEY)
        if isinstance(cached, dict) and "value" in cached:
            value = cached["value"]
            if isinstance(value, dict):
                announcement = AnnouncementOut.model_validate(value)
                if ann_svc.deadline_passed(announcement.expires_at) or ann_svc.deadline_passed(
                    announcement.urgent_until
                ):
                    return None
                return announcement
            return None
    scope = await _viewer_scope(db, viewer)
    ann = await ann_svc.get_active_urgent(db, scope=scope)
    if ann is None:
        if viewer is None:
            await cache_set(
                _PUBLIC_ACTIVE_URGENT_CACHE_KEY,
                {"value": None},
                ttl=_PUBLIC_ACTIVE_URGENT_CACHE_TTL_SECONDS,
            )
        return None
    result = _enrich(ann)
    if viewer is None:
        await cache_set(
            _PUBLIC_ACTIVE_URGENT_CACHE_KEY,
            {"value": result.model_dump(mode="json")},
            ttl=_PUBLIC_ACTIVE_URGENT_CACHE_TTL_SECONDS,
        )
    return result


@router.get("", response_model=list[AnnouncementListItem], summary="列出已發布公告")
async def list_announcements(
    db: DbDep,
    viewer: OptionalUser,
    org_id: uuid.UUID | None = Query(None, description="篩選特定組織的公告（None=全站）"),
    skip: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
) -> list[AnnouncementListItem]:
    """列出已發布且檢視者可見的公告，依發布時間倒序排列。"""
    cache_key = None
    if viewer is None:
        cache_key = _public_announcement_list_cache_key(org_id, skip, limit)
        cached = await cache_get(cache_key)
        if isinstance(cached, list):
            try:
                items = [AnnouncementListItem.model_validate(item) for item in cached]
                return [item for item in items if not ann_svc.deadline_passed(item.expires_at)]
            except Exception:
                pass
    scope = await _viewer_scope(db, viewer)
    anns = await ann_svc.list_announcements(
        db,
        org_id=org_id,
        published_only=True,
        skip=skip,
        limit=limit,
        scope=scope,
    )
    result = []
    for ann in anns:
        item = AnnouncementListItem.model_validate(ann)
        author = getattr(ann, "author", None)
        if author:
            item.author_name = getattr(author, "display_name", "")
        org = getattr(ann, "org", None)
        item.org_name = getattr(org, "name", None)
        result.append(item)
    if cache_key is not None:
        await cache_set(
            cache_key,
            [item.model_dump(mode="json") for item in result],
            ttl=_PUBLIC_ANNOUNCEMENT_LIST_CACHE_TTL_SECONDS,
        )
    return result


# ── 需要登入 + 權限的端點 ──────────────────────────────────────────────────────


@router.get(
    "/admin/all", response_model=list[AnnouncementListItem], summary="列出所有公告（含草稿）"
)
async def list_all_announcements(
    db: DbDep,
    user: CurrentUser,
    org_id: uuid.UUID | None = Query(None),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
) -> list[AnnouncementListItem]:
    """管理員用：列出所有公告（含草稿）。"""
    await _require_announcement_action(db, user, PermissionCode.ANNOUNCEMENT_CREATE)
    anns = await ann_svc.list_announcements(
        db, org_id=org_id, published_only=False, skip=skip, limit=limit
    )
    result = []
    for ann in anns:
        item = AnnouncementListItem.model_validate(ann)
        author = getattr(ann, "author", None)
        if author:
            item.author_name = getattr(author, "display_name", "")
        org = getattr(ann, "org", None)
        item.org_name = getattr(org, "name", None)
        result.append(item)
    return result


@router.get("/{ann_id}", response_model=AnnouncementOut, summary="取得公告詳情")
async def get_announcement(
    ann_id: uuid.UUID, db: DbDep, current_user: OptionalUser
) -> AnnouncementOut:
    ann = await ann_svc.get(db, ann_id)
    if not await _can_manage(db, current_user):
        is_author = current_user is not None and ann.author_id == current_user.id
        if ann_svc.deadline_passed(ann.expires_at) and not is_author:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="公告不存在")
        # 草稿僅作者與管理者可見
        if not ann.is_published and not is_author:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="公告不存在")
        scope = await _viewer_scope(db, current_user)
        if not ann_svc.is_visible_to(ann, scope):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="公告不存在")
    if current_user is not None:
        await ann_svc.record_read(db, ann_id, current_user.id)
    return _enrich(ann)


@router.get(
    "/{ann_id}/stats",
    response_model=AnnouncementStatsOut,
    summary="取得公告閱讀統計（需 announcement:view_stats）",
)
async def get_announcement_stats(
    ann_id: uuid.UUID,
    db: DbDep,
    user: CurrentUser,
) -> AnnouncementStatsOut:
    await ann_svc.get(db, ann_id)
    await _require_announcement_action(db, user, PermissionCode.ANNOUNCEMENT_VIEW_STATS)
    return await ann_svc.get_stats(db, ann_id)


@router.post(
    "",
    response_model=AnnouncementOut,
    status_code=status.HTTP_201_CREATED,
    summary="建立公告（需 announcement:create）",
)
async def create_announcement(
    body: AnnouncementCreate,
    db: DbDep,
    user: CurrentUser,
) -> AnnouncementOut:
    await _require_announcement_action(db, user, PermissionCode.ANNOUNCEMENT_CREATE)
    if body.is_urgent or body.show_on_every_visit or body.urgent_until is not None:
        await _require_announcement_action(db, user, PermissionCode.ANNOUNCEMENT_SET_URGENT)
    try:
        ann = await ann_svc.create(db, user, body)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(e)) from e
    await audit_svc.record(
        db,
        entity_type="announcement",
        entity_id=str(ann.id),
        action="announcement.create",
        actor_id=str(user.id),
        actor_email=user.email,
        meta={
            "title": ann.title,
            "org_id": str(ann.org_id) if ann.org_id else None,
            "published_at": ann.published_at.isoformat() if ann.published_at else None,
            "expires_at": ann.expires_at.isoformat() if ann.expires_at else None,
        },
        summary=f"建立公告「{ann.title}」",
    )
    await emit_announcement_notice(db, ann)
    await cache_invalidate_dashboard()
    await cache_invalidate(_PUBLIC_ACTIVE_URGENT_CACHE_KEY)
    await broadcast_public_urgent_changed(ann.id)
    return _enrich(ann)


@router.patch(
    "/{ann_id}",
    response_model=AnnouncementOut,
    summary="更新公告（需 announcement:edit）",
)
async def update_announcement(
    ann_id: uuid.UUID,
    body: AnnouncementUpdate,
    db: DbDep,
    user: CurrentUser,
) -> AnnouncementOut:
    before = await ann_svc.get(db, ann_id)
    await _require_announcement_action(db, user, PermissionCode.ANNOUNCEMENT_EDIT)
    if any(
        field in body.model_fields_set and getattr(body, field) != getattr(before, field)
        for field in ("is_urgent", "urgent_until", "show_on_every_visit")
        if getattr(body, field) is not None or field == "urgent_until"
    ):
        await _require_announcement_action(db, user, PermissionCode.ANNOUNCEMENT_SET_URGENT)
    before_meta = {
        "title": before.title,
        "is_published": before.is_published,
        "org_id": str(before.org_id) if before.org_id else None,
        "published_at": before.published_at.isoformat() if before.published_at else None,
        "expires_at": before.expires_at.isoformat() if before.expires_at else None,
        "is_urgent": before.is_urgent,
        "urgent_until": before.urgent_until.isoformat() if before.urgent_until else None,
    }
    try:
        ann = await ann_svc.update(db, ann_id, body, user)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(e)) from e
    await audit_svc.record(
        db,
        entity_type="announcement",
        entity_id=str(ann.id),
        action="announcement.update",
        actor_id=str(user.id),
        actor_email=user.email,
        meta={
            "before": before_meta,
            "after": {
                "title": ann.title,
                "is_published": ann.is_published,
                "org_id": str(ann.org_id) if ann.org_id else None,
                "published_at": ann.published_at.isoformat() if ann.published_at else None,
                "expires_at": ann.expires_at.isoformat() if ann.expires_at else None,
                "is_urgent": ann.is_urgent,
                "urgent_until": ann.urgent_until.isoformat() if ann.urgent_until else None,
            },
        },
        summary=f"更新公告「{ann.title}」",
    )
    await cache_invalidate_dashboard()
    await cache_invalidate(_PUBLIC_ACTIVE_URGENT_CACHE_KEY)
    await broadcast_public_urgent_changed(ann.id)
    return _enrich(ann)


@router.post(
    "/{ann_id}/publish",
    response_model=AnnouncementOut,
    summary="發布公告（需 announcement:publish）",
)
async def publish_announcement(
    ann_id: uuid.UUID,
    db: DbDep,
    user: CurrentUser,
) -> AnnouncementOut:
    await ann_svc.get(db, ann_id)
    await _require_announcement_action(db, user, PermissionCode.ANNOUNCEMENT_PUBLISH)
    ann = await ann_svc.publish(db, ann_id)
    await audit_svc.record(
        db,
        entity_type="announcement",
        entity_id=str(ann.id),
        action="announcement.publish",
        actor_id=str(user.id),
        actor_email=user.email,
        meta={"published_at": ann.published_at.isoformat() if ann.published_at else None},
        summary=f"發布公告「{ann.title}」",
    )
    await emit_announcement_notice(db, ann)
    await cache_invalidate_dashboard()
    await cache_invalidate(_PUBLIC_ACTIVE_URGENT_CACHE_KEY)
    try:
        from api.services.outbox import emit as outbox_emit

        await outbox_emit(
            db,
            event_type="announcement.published",
            payload={
                "announcement_id": str(ann.id),
                "title": ann.title,
                "org_id": str(ann.org_id) if ann.org_id else None,
                "actor_id": str(user.id),
            },
        )
    except Exception:
        pass
    await broadcast_public_urgent_changed(ann.id)
    # 治理匯流：公告發布經 audit_svc.record()（action="announcement.publish"）統一橋接，
    # 不再於此手寫 ingest。
    return _enrich(ann)


@router.post(
    "/{ann_id}/unpublish",
    response_model=AnnouncementOut,
    summary="取消發布公告（需 announcement:publish）",
)
async def unpublish_announcement(
    ann_id: uuid.UUID,
    db: DbDep,
    user: CurrentUser,
) -> AnnouncementOut:
    await ann_svc.get(db, ann_id)
    await _require_announcement_action(db, user, PermissionCode.ANNOUNCEMENT_PUBLISH)
    ann = await ann_svc.unpublish(db, ann_id)
    await audit_svc.record(
        db,
        entity_type="announcement",
        entity_id=str(ann.id),
        action="announcement.unpublish",
        actor_id=str(user.id),
        actor_email=user.email,
        meta={"published_at": ann.published_at.isoformat() if ann.published_at else None},
        summary=f"取消發布公告「{ann.title}」",
    )
    await cache_invalidate_dashboard()
    await cache_invalidate(_PUBLIC_ACTIVE_URGENT_CACHE_KEY)
    await broadcast_public_urgent_changed(ann.id)
    return _enrich(ann)


@router.patch(
    "/{ann_id}/urgent",
    response_model=AnnouncementOut,
    summary="設定重要公告狀態（需 announcement:set_urgent）",
)
async def set_urgent(
    ann_id: uuid.UUID,
    body: AnnouncementUpdate,
    db: DbDep,
    user: CurrentUser,
) -> AnnouncementOut:
    """僅允許修改重要公告的顯示與期限設定。"""
    await ann_svc.get(db, ann_id)
    await _require_announcement_action(db, user, PermissionCode.ANNOUNCEMENT_SET_URGENT)
    filtered = AnnouncementUpdate(
        is_urgent=body.is_urgent,
        urgent_until=body.urgent_until,
        show_on_every_visit=body.show_on_every_visit,
    )
    ann = await ann_svc.update(db, ann_id, filtered, user)
    await audit_svc.record(
        db,
        entity_type="announcement",
        entity_id=str(ann.id),
        action="announcement.set_urgent",
        actor_id=str(user.id),
        actor_email=user.email,
        meta={
            "is_urgent": ann.is_urgent,
            "urgent_until": ann.urgent_until.isoformat() if ann.urgent_until else None,
            "show_on_every_visit": ann.show_on_every_visit,
        },
        summary=f"設定公告「{ann.title}」重要狀態",
    )
    await cache_invalidate_dashboard()
    await cache_invalidate(_PUBLIC_ACTIVE_URGENT_CACHE_KEY)
    await broadcast_public_urgent_changed(ann.id)
    return _enrich(ann)


@router.delete(
    "/{ann_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="刪除公告（需 announcement:edit）",
)
async def delete_announcement(
    ann_id: uuid.UUID,
    db: DbDep,
    user: CurrentUser,
) -> None:
    ann = await ann_svc.get(db, ann_id)
    await _require_announcement_action(db, user, PermissionCode.ANNOUNCEMENT_EDIT)
    await audit_svc.record(
        db,
        entity_type="announcement",
        entity_id=str(ann.id),
        action="announcement.delete",
        actor_id=str(user.id),
        actor_email=user.email,
        meta={"title": ann.title, "org_id": str(ann.org_id) if ann.org_id else None},
        summary=f"刪除公告「{ann.title}」",
    )
    await ann_svc.delete(db, ann_id)
    await cache_invalidate_dashboard()
    await cache_invalidate(_PUBLIC_ACTIVE_URGENT_CACHE_KEY)
    await broadcast_public_urgent_changed(ann_id)


# ── 媒體管理 ───────────────────────────────────────────────────────────────────


@router.post(
    "/{ann_id}/media",
    response_model=AnnouncementMediaOut,
    status_code=status.HTTP_201_CREATED,
    summary="上傳公告媒體（需 announcement:media_manage）",
)
async def upload_media(
    ann_id: uuid.UUID,
    db: DbDep,
    user: CurrentUser,
    file: UploadFile = File(...),
) -> AnnouncementMediaOut:
    await ann_svc.get(db, ann_id)
    await _require_announcement_action(db, user, PermissionCode.ANNOUNCEMENT_MEDIA_MANAGE)
    storage = get_storage()
    media = await ann_svc.upload_media(db, ann_id, file, storage)
    await audit_svc.record(
        db,
        entity_type="announcement_media",
        entity_id=str(media.id),
        action="announcement.media_upload",
        actor_id=str(user.id),
        actor_email=user.email,
        meta={"announcement_id": str(ann_id), "filename": media.filename},
        summary=f"上傳公告媒體「{media.filename}」",
    )
    out = AnnouncementMediaOut.model_validate(media)
    out.url = f"/uploads/{media.storage_key}"
    return out


@router.delete(
    "/{ann_id}/media/{media_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="刪除公告媒體（需 announcement:media_manage）",
)
async def delete_media(
    ann_id: uuid.UUID,
    media_id: uuid.UUID,
    db: DbDep,
    user: CurrentUser,
) -> None:
    await ann_svc.get(db, ann_id)
    await _require_announcement_action(db, user, PermissionCode.ANNOUNCEMENT_MEDIA_MANAGE)
    storage = get_storage()
    await audit_svc.record(
        db,
        entity_type="announcement_media",
        entity_id=str(media_id),
        action="announcement.media_delete",
        actor_id=str(user.id),
        actor_email=user.email,
        meta={"announcement_id": str(ann_id)},
        summary="刪除公告媒體",
    )
    await ann_svc.delete_media(db, ann_id, media_id, storage)
