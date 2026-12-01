"""自治機關專頁路由：公開瀏覽與組織範圍維護。"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, cast
from urllib.parse import urlsplit

from authlib.integrations.base_client import OAuthError
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import RedirectResponse, Response
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from api.core.clock import local_today
from api.core.config import settings
from api.core.database import get_db
from api.core.permission_codes import PermissionCode
from api.dependencies.auth import get_current_active_user, get_optional_user
from api.models.agency import (
    AgencyCalendarTopic,
    AgencyEntry,
    AgencyProfile,
    UserGoogleCalendarConfig,
)
from api.models.project import Project
from api.models.user import User
from api.schemas.agency import (
    AgencyCalendarTopicCreate,
    AgencyCalendarTopicOut,
    AgencyEntryCreate,
    AgencyEntryOut,
    AgencyEntryUpdate,
    AgencyListItem,
    AgencyManageOut,
    AgencyProfileAdminUpdate,
    AgencyProfileCreate,
    AgencyProfileOut,
    AgencyProfileUpdate,
    AgencyPublicOut,
    CalendarEventOut,
    CouncilProposalPublicOut,
    GoogleCalendarEventOut,
    GoogleCalendarEventReference,
    GoogleCalendarEventUpdate,
)
from api.services import agency as agency_svc
from api.services import agency_calendar as calendar_svc
from api.services import audit as audit_svc
from api.services import google_calendar_edit
from api.services._base import apply_updates
from api.services.agency_recurrence import monthly_occurrences
from api.services.permission import get_user_permission_codes

router = APIRouter(prefix="/agencies", tags=["自治機關"])

DbDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_active_user)]
OptionalUser = Annotated[User | None, Depends(get_optional_user)]


async def _audit(
    db: AsyncSession, user: User, entity: AgencyProfile | AgencyEntry, action: str, meta: dict
) -> None:
    await audit_svc.record(
        db,
        entity_type="agency_entry" if isinstance(entity, AgencyEntry) else "agency_profile",
        entity_id=str(entity.id),
        action=action,
        actor_id=str(user.id),
        actor_email=user.email,
        meta=meta,
        summary=f"{action}「{getattr(entity, 'name', None) or getattr(entity, 'title', '')}」",
    )


async def _managed_agency(db: AsyncSession, user: User, agency_id: uuid.UUID) -> AgencyProfile:
    agency = await agency_svc.get_profile(db, agency_id)
    if agency is None:
        raise HTTPException(status_code=404, detail="機關不存在")
    if not await agency_svc.can_manage(db, user, agency):
        raise HTTPException(status_code=403, detail="需要該機關維護組織的 agency:manage 權限")
    return agency


async def _require_site_admin(db: AsyncSession, user: User) -> None:
    if not await agency_svc.is_site_admin(db, user):
        raise HTTPException(status_code=403, detail="需要權限：site:manage")


async def _ensure_org(db: AsyncSession, org_id: uuid.UUID | None) -> None:
    if org_id is not None and not await agency_svc.org_exists(db, org_id):
        raise HTTPException(status_code=422, detail="維護組織不存在")


# --- 維護（需登入；/manage 必須在 /{slug} 之前註冊） ---------------------------------


def _google_calendar_redirect_uri() -> str:
    login_uri = settings.GOOGLE_REDIRECT_URI
    suffix = "/auth/google/callback"
    if login_uri.endswith(suffix):
        base = login_uri[: -len(suffix)]
        parsed = urlsplit(base)
        if parsed.hostname not in {"localhost", "127.0.0.1", "::1"} and not parsed.path.rstrip(
            "/"
        ).endswith("/api"):
            base = f"{base.rstrip('/')}/api"
        return f"{base}/agencies/google-calendar/callback"
    parsed = urlsplit(login_uri)
    prefix = "" if parsed.hostname in {"localhost", "127.0.0.1", "::1"} else "/api"
    return f"{parsed.scheme}://{parsed.netloc}{prefix}/agencies/google-calendar/callback"


@router.get("/google-calendar/status", summary="Google 日曆連結狀態")
async def google_calendar_status(db: DbDep, user: CurrentUser) -> dict:
    config = await agency_svc.get_google_calendar_config(db, user.id)
    return {
        "connected": bool(config and config.refresh_token_enc),
        "email": config.authorized_email if config else None,
    }


@router.get("/google-calendar/authorize", summary="連結 Google 日曆")
async def google_calendar_authorize(request: Request, user: CurrentUser) -> RedirectResponse:
    from api.core.oauth import google_calendar

    if not settings.GOOGLE_CLIENT_ID or not settings.GOOGLE_CLIENT_SECRET:
        raise HTTPException(status_code=503, detail="尚未設定 Google 授權")
    request.session["gcalendar_user_id"] = str(user.id)
    return cast(
        RedirectResponse,
        await google_calendar.authorize_redirect(request, _google_calendar_redirect_uri()),
    )


@router.get("/google-calendar/callback", include_in_schema=False)
async def google_calendar_callback(
    request: Request, db: DbDep, user: CurrentUser
) -> RedirectResponse:
    from api.core.field_crypto import FieldEncryptionError
    from api.core.oauth import google_calendar

    destination = f"{settings.FRONTEND_BASE_URL.rstrip('/')}/admin/agencies"
    owner = request.session.pop("gcalendar_user_id", None)
    if owner != str(user.id):
        return RedirectResponse(f"{destination}?google_calendar=session_expired")
    try:
        token = await google_calendar.authorize_access_token(request)
        access, refresh = token.get("access_token"), token.get("refresh_token")
        email = (token.get("userinfo") or {}).get("email")
        if not isinstance(access, str) or not access or not isinstance(email, str) or not email:
            return RedirectResponse(f"{destination}?google_calendar=authorization_failed")
        config = await agency_svc.get_google_calendar_config(db, user.id)
        if not refresh and (
            config is None or config.authorized_email != email or not config.refresh_token_enc
        ):
            return RedirectResponse(f"{destination}?google_calendar=authorization_failed")
        if config is None:
            config = UserGoogleCalendarConfig(user_id=user.id)
            db.add(config)
        config.access_token = access
        if refresh:
            config.refresh_token = refresh
        config.authorized_email = email
        expires_at = token.get("expires_at")
        config.token_expiry = (
            datetime.fromtimestamp(float(expires_at), tz=UTC)
            if expires_at
            else datetime.now(UTC) + timedelta(seconds=int(token.get("expires_in") or 3600))
        )
        await db.flush()
    except (OAuthError, FieldEncryptionError, ValueError, TypeError):
        await db.rollback()
        return RedirectResponse(f"{destination}?google_calendar=authorization_failed")
    return RedirectResponse(f"{destination}?google_calendar=connected")


@router.delete(
    "/google-calendar/connection", status_code=204, summary="解除本系統的 Google 日曆連結"
)
async def disconnect_google_calendar(db: DbDep, user: CurrentUser) -> None:
    config = await agency_svc.get_google_calendar_config(db, user.id)
    if config is not None:
        await db.delete(config)


@router.post(
    "/manage/{agency_id}/google-calendar/event", status_code=204, summary="編輯一筆 Google 日程"
)
async def update_google_calendar_event(
    agency_id: uuid.UUID, data: GoogleCalendarEventUpdate, db: DbDep, user: CurrentUser
) -> None:
    from api.core.field_crypto import FieldEncryptionError

    agency = await _managed_agency(db, user, agency_id)
    config = await agency_svc.get_google_calendar_config(db, user.id)
    if config is None or not config.refresh_token_enc:
        raise HTTPException(status_code=409, detail="請先連結有編輯權限的 Google 帳號")
    try:
        await google_calendar_edit.update_occurrence(db, agency, config, data)
    except google_calendar_edit.CalendarEditError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    except FieldEncryptionError as exc:
        raise HTTPException(status_code=503, detail="無法讀取 Google 授權，請聯絡管理員") from exc
    await audit_svc.record(
        db,
        entity_type="agency_profile",
        entity_id=str(agency.id),
        action="agency.google_calendar.update",
        actor_id=str(user.id),
        actor_email=user.email,
        meta={},
        summary="更新 Google 日曆中的日程",
    )


@router.post(
    "/manage/{agency_id}/google-calendar/event/read", response_model=GoogleCalendarEventOut
)
async def read_google_calendar_event(
    agency_id: uuid.UUID, data: GoogleCalendarEventReference, db: DbDep, user: CurrentUser
) -> GoogleCalendarEventOut:
    from api.core.field_crypto import FieldEncryptionError

    agency = await _managed_agency(db, user, agency_id)
    config = await agency_svc.get_google_calendar_config(db, user.id)
    if config is None or not config.refresh_token_enc:
        raise HTTPException(status_code=409, detail="請先連結有編輯權限的 Google 帳號")
    try:
        return await google_calendar_edit.read_occurrence(db, agency, config, data)
    except google_calendar_edit.CalendarEditError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    except FieldEncryptionError as exc:
        raise HTTPException(status_code=503, detail="無法讀取 Google 授權，請聯絡管理員") from exc


async def _managed_topic(
    db: AsyncSession, agency_id: uuid.UUID, topic_id: uuid.UUID
) -> AgencyCalendarTopic:
    topic = await agency_svc.get_calendar_topic(db, agency_id, topic_id)
    if topic is None:
        raise HTTPException(status_code=404, detail="找不到此機關的日程主題")
    return topic


async def _check_topic_project(db: AsyncSession, user: User, project_id: uuid.UUID | None) -> None:
    """只能對應到自己開得了的活動（負責人或活動管理者），避免把日程塞進別人的活動。"""
    if project_id is None:
        return
    project = await db.get(Project, project_id)
    allowed = project is not None and project.is_active
    if allowed and project is not None and project.owner_id != user.id and not user.is_superuser:
        codes = await get_user_permission_codes(db, user.id)
        allowed = PermissionCode.PROJECT_MANAGE in codes or PermissionCode.ADMIN_ALL in codes
    if not allowed:
        raise HTTPException(status_code=422, detail="找不到要對應的活動")


@router.get("/manage/{agency_id}/calendar-topics", response_model=list[AgencyCalendarTopicOut])
async def list_calendar_topics(
    agency_id: uuid.UUID, db: DbDep, user: CurrentUser
) -> list[AgencyCalendarTopic]:
    await _managed_agency(db, user, agency_id)
    return await agency_svc.list_calendar_topics(db, agency_id)


@router.post(
    "/manage/{agency_id}/calendar-topics", response_model=AgencyCalendarTopicOut, status_code=201
)
async def create_calendar_topic(
    agency_id: uuid.UUID, data: AgencyCalendarTopicCreate, db: DbDep, user: CurrentUser
) -> AgencyCalendarTopic:
    await _managed_agency(db, user, agency_id)
    await _check_topic_project(db, user, data.project_id)
    topic = AgencyCalendarTopic(agency_id=agency_id, **data.model_dump())
    db.add(topic)
    await db.flush()
    await audit_svc.record(
        db,
        entity_type="agency_calendar_topic",
        entity_id=str(topic.id),
        action="agency.calendar_topic.create",
        actor_id=str(user.id),
        actor_email=user.email,
        meta={"agency_id": str(agency_id)},
        summary=f"建立日程主題「{topic.name}」",
    )
    return topic


@router.put("/manage/{agency_id}/calendar-topics/{topic_id}", response_model=AgencyCalendarTopicOut)
async def update_calendar_topic(
    agency_id: uuid.UUID,
    topic_id: uuid.UUID,
    data: AgencyCalendarTopicCreate,
    db: DbDep,
    user: CurrentUser,
) -> AgencyCalendarTopic:
    await _managed_agency(db, user, agency_id)
    topic = await _managed_topic(db, agency_id, topic_id)
    await _check_topic_project(db, user, data.project_id)
    topic.name = data.name
    topic.links = [link.model_dump() for link in data.links]
    topic.project_id = data.project_id
    topic.is_public = data.is_public
    await db.flush()
    await audit_svc.record(
        db,
        entity_type="agency_calendar_topic",
        entity_id=str(topic.id),
        action="agency.calendar_topic.update",
        actor_id=str(user.id),
        actor_email=user.email,
        meta={"agency_id": str(agency_id)},
        summary=f"更新日程主題「{topic.name}」",
    )
    return topic


@router.get("/manage", response_model=list[AgencyManageOut], summary="可維護的機關")
async def list_manageable(db: DbDep, user: CurrentUser) -> list[AgencyManageOut]:
    return await agency_svc.list_manageable(db, user)


@router.post(
    "/manage",
    response_model=AgencyProfileOut,
    status_code=status.HTTP_201_CREATED,
    summary="建立機關專頁（網站管理員）",
)
async def create_agency(data: AgencyProfileCreate, db: DbDep, user: CurrentUser) -> AgencyProfile:
    await _require_site_admin(db, user)
    await _ensure_org(db, data.org_id)
    agency = AgencyProfile(**data.model_dump())
    db.add(agency)
    try:
        await db.flush()
    except IntegrityError as e:
        await db.rollback()
        raise HTTPException(status_code=409, detail="機關 slug 已存在") from e
    await _audit(db, user, agency, "agency.create", data.model_dump(mode="json"))
    return agency


@router.patch("/manage/{agency_id}", response_model=AgencyProfileOut, summary="更新機關介紹")
async def update_agency(
    agency_id: uuid.UUID, data: AgencyProfileUpdate, db: DbDep, user: CurrentUser
) -> AgencyProfile:
    agency = await _managed_agency(db, user, agency_id)
    payload = apply_updates(agency, data)
    await db.flush()
    await _audit(db, user, agency, "agency.update", {"fields": sorted(payload)})
    return agency


@router.patch(
    "/manage/{agency_id}/admin",
    response_model=AgencyProfileOut,
    summary="更新機關結構設定（網站管理員）",
)
async def admin_update_agency(
    agency_id: uuid.UUID, data: AgencyProfileAdminUpdate, db: DbDep, user: CurrentUser
) -> AgencyProfile:
    await _require_site_admin(db, user)
    agency = await agency_svc.get_profile(db, agency_id)
    if agency is None:
        raise HTTPException(status_code=404, detail="機關不存在")
    await _ensure_org(db, data.org_id)
    payload = apply_updates(agency, data)
    try:
        await db.flush()
    except IntegrityError as e:
        await db.rollback()
        raise HTTPException(status_code=409, detail="機關 slug 已存在") from e
    await _audit(
        db, user, agency, "agency.admin_update", data.model_dump(mode="json", include=set(payload))
    )
    return agency


@router.post(
    "/manage/{agency_id}/entries/{entry_id}/occurrences/{occurrence_date}",
    response_model=AgencyEntryOut,
    status_code=201,
    summary="單獨調整重複日程的一次日期",
)
async def update_calendar_occurrence(
    agency_id: uuid.UUID,
    entry_id: uuid.UUID,
    occurrence_date: date,
    data: AgencyEntryUpdate,
    db: DbDep,
    user: CurrentUser,
) -> AgencyEntry:
    await _managed_agency(db, user, agency_id)
    entry = await agency_svc.get_entry_for_update(db, agency_id, entry_id)
    if entry is None:
        raise HTTPException(status_code=404, detail="項目不存在")
    if (
        not entry.repeat_rule
        or not entry.occurred_on
        or occurrence_date.isoformat() in entry.excluded_dates
    ):
        raise HTTPException(status_code=409, detail="此日期不是可修改的重複日程")
    if not monthly_occurrences(
        entry.occurred_on, occurrence_date, occurrence_date, entry.repeat_rule, entry.repeat_until
    ):
        raise HTTPException(status_code=422, detail="此日期不在重複規則中")
    fields = (
        "kind",
        "title",
        "reference_no",
        "status",
        "summary",
        "body_md",
        "outcome_md",
        "occurred_on",
        "end_on",
        "starts_at",
        "ends_at",
        "time_slots",
        "location",
        "link_url",
        "show_on_calendar",
        "show_in_ticker",
        "emphasis_audience",
        "is_published",
        "sort_order",
        "topic_id",
    )
    values = {field: getattr(entry, field) for field in fields}
    offset = occurrence_date - entry.occurred_on
    for field in ("occurred_on", "end_on", "starts_at", "ends_at"):
        if values[field] is not None:
            values[field] += offset
    changes = data.model_dump(exclude_unset=True)
    if changes.get("repeat_rule") is not None or changes.get("repeat_until") is not None:
        raise HTTPException(status_code=422, detail="單次調整不能設定重複規則")
    changes.pop("repeat_rule", None)
    changes.pop("repeat_until", None)
    values.update(changes)
    if values["topic_id"] is not None:
        await _managed_topic(db, agency_id, values["topic_id"])
    try:
        agency_svc.normalize_calendar_range(values)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    child = AgencyEntry(agency_id=agency_id, parent_entry_id=entry.id, **values)
    entry.excluded_dates = [*entry.excluded_dates, occurrence_date.isoformat()]
    db.add(child)
    await db.flush()
    await _audit(
        db,
        user,
        child,
        "agency.entry.occurrence_update",
        {"parent_id": str(entry.id), "original_date": occurrence_date.isoformat()},
    )
    return child


@router.delete(
    "/manage/{agency_id}", status_code=status.HTTP_204_NO_CONTENT, summary="刪除機關（網站管理員）"
)
async def delete_agency(agency_id: uuid.UUID, db: DbDep, user: CurrentUser) -> None:
    await _require_site_admin(db, user)
    agency = await agency_svc.get_profile(db, agency_id)
    if agency is None:
        raise HTTPException(status_code=404, detail="機關不存在")
    await _audit(db, user, agency, "agency.delete", {"slug": agency.slug})
    await db.delete(agency)


@router.get(
    "/manage/{agency_id}/entries", response_model=list[AgencyEntryOut], summary="機關公開項目"
)
async def list_entries(agency_id: uuid.UUID, db: DbDep, user: CurrentUser) -> list[AgencyEntry]:
    await _managed_agency(db, user, agency_id)
    return await agency_svc.list_entries(db, agency_id, published_only=False)


@router.post(
    "/manage/{agency_id}/entries",
    response_model=AgencyEntryOut,
    status_code=status.HTTP_201_CREATED,
    summary="新增機關公開項目",
)
async def create_entry(
    agency_id: uuid.UUID, data: AgencyEntryCreate, db: DbDep, user: CurrentUser
) -> AgencyEntry:
    agency = await _managed_agency(db, user, agency_id)
    if data.topic_id is not None:
        await _managed_topic(db, agency_id, data.topic_id)
    try:
        entry = await agency_svc.create_entry(db, agency, data)
    except agency_svc.EntryKindNotAllowed as e:
        raise HTTPException(status_code=422, detail="此機關不提供這種項目類型") from e
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    await _audit(db, user, entry, "agency.entry.create", {"kind": entry.kind})
    return entry


async def _managed_entry(
    db: AsyncSession, user: User, agency_id: uuid.UUID, entry_id: uuid.UUID
) -> AgencyEntry:
    await _managed_agency(db, user, agency_id)
    entry = await agency_svc.get_entry(db, agency_id, entry_id)
    if entry is None:
        raise HTTPException(status_code=404, detail="項目不存在")
    return entry


@router.patch(
    "/manage/{agency_id}/entries/{entry_id}",
    response_model=AgencyEntryOut,
    summary="更新機關公開項目",
)
async def update_entry(
    agency_id: uuid.UUID,
    entry_id: uuid.UUID,
    data: AgencyEntryUpdate,
    db: DbDep,
    user: CurrentUser,
) -> AgencyEntry:
    entry = await _managed_entry(db, user, agency_id, entry_id)
    payload = data.model_dump(exclude_unset=True)
    if payload.get("topic_id") is not None:
        await _managed_topic(db, agency_id, payload["topic_id"])
    calendar_fields = (
        "occurred_on",
        "end_on",
        "starts_at",
        "ends_at",
        "time_slots",
        "repeat_rule",
        "repeat_until",
    )
    if any(field in payload for field in calendar_fields):
        values = {field: payload.get(field, getattr(entry, field)) for field in calendar_fields}
        if "time_slots" not in payload and any(
            field in payload for field in ("starts_at", "ends_at")
        ):
            values["time_slots"] = []
            payload["time_slots"] = []
        try:
            agency_svc.normalize_calendar_range(values)
        except ValueError as e:
            raise HTTPException(status_code=422, detail=str(e)) from e
        for field in ("end_on", "starts_at", "ends_at", "time_slots"):
            payload[field] = values[field]
    for field, value in payload.items():
        setattr(entry, field, value)
    await db.flush()
    await _audit(db, user, entry, "agency.entry.update", {"fields": sorted(payload)})
    return entry


@router.delete(
    "/manage/{agency_id}/entries/{entry_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="刪除機關公開項目",
)
async def delete_entry(
    agency_id: uuid.UUID, entry_id: uuid.UUID, db: DbDep, user: CurrentUser
) -> None:
    entry = await _managed_entry(db, user, agency_id, entry_id)
    await _audit(db, user, entry, "agency.entry.delete", {"kind": entry.kind})
    await db.delete(entry)


# --- 公開 ---------------------------------------------------------------------------


@router.get("", response_model=list[AgencyListItem], summary="公開機關清單")
async def list_public(db: DbDep) -> list[AgencyProfile]:
    return await agency_svc.list_published(db)


_CALENDAR_MAX_DAYS = 120


@router.get(
    "/calendar/audience",
    response_model=list[uuid.UUID],
    summary="目前使用者所屬的公開行事曆機關",
)
async def get_calendar_audience(
    db: DbDep, user: OptionalUser, response: Response
) -> list[uuid.UUID]:
    response.headers["Cache-Control"] = "private, no-store"
    if user is None:
        return []
    return await calendar_svc.list_calendar_audience(db, user.id)


@router.get("/calendar", response_model=list[CalendarEventOut], summary="首頁行事曆")
async def get_calendar(
    db: DbDep,
    start: date | None = Query(None),
    end: date | None = Query(None),
) -> list[CalendarEventOut]:
    start = start or local_today().replace(day=1)
    end = end or start + timedelta(days=90)
    if end < start or (end - start).days > _CALENDAR_MAX_DAYS:
        raise HTTPException(status_code=422, detail=f"查詢區間需在 {_CALENDAR_MAX_DAYS} 天內")
    return await calendar_svc.list_calendar(db, start, end)


@router.get(
    "/calendar.ics",
    response_class=Response,
    summary="行事曆 iCal 訂閱",
    responses={200: {"content": {"text/calendar": {}}}},
)
async def get_calendar_ics(db: DbDep) -> Response:
    today = local_today()
    events = await calendar_svc.list_calendar(
        db, today - timedelta(days=30), today + timedelta(days=365)
    )
    body = calendar_svc.render_ics(
        events, site_url=settings.FRONTEND_BASE_URL.rstrip("/"), name="新竹高中班聯會行事曆"
    )
    return Response(
        content=body,
        media_type="text/calendar; charset=utf-8",
        headers={"Cache-Control": "public, max-age=900"},
    )


@router.get(
    "/council-proposals/{proposal_id}",
    response_model=CouncilProposalPublicOut,
    summary="公開議案內容",
)
async def get_public_proposal(proposal_id: uuid.UUID, db: DbDep) -> object:
    proposal = await agency_svc.get_public_proposal(db, proposal_id)
    if proposal is None:
        raise HTTPException(status_code=404, detail="議案不存在或尚未受理")
    return proposal


@router.get("/{slug}", response_model=AgencyPublicOut, summary="公開機關專頁")
async def get_public(slug: str, db: DbDep) -> AgencyPublicOut:
    page = await agency_svc.get_public(db, slug)
    if page is None:
        raise HTTPException(status_code=404, detail="機關專頁不存在")
    return page
