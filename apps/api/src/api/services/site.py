"""公開官網 service。"""

from __future__ import annotations

import re
import uuid
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import Select, and_, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from api.core.clock import local_today
from api.models.org import Position, UserPosition
from api.models.site import (
    PublicLink,
    PublicLinkCategory,
    PublicOfficerProfile,
    PublicSitePage,
    PublicSiteSettings,
)
from api.models.user import User
from api.schemas.site import (
    PublicLinkCategoryCreate,
    PublicLinkCategoryUpdate,
    PublicLinkCreate,
    PublicLinkTreeUpdate,
    PublicLinkUpdate,
    PublicOfficerCandidateOut,
    PublicOfficerOut,
    PublicOfficerProfileCreate,
    PublicOfficerProfileUpdate,
    PublicSitePageCreate,
    PublicSitePageUpdate,
    PublicSiteSettingsUpdate,
)
from api.services._base import apply_updates

DEFAULT_SETTINGS = {
    "site_title": "新竹高中班聯會",
    "site_description": "國立新竹高級中學班級聯合自治會公開網站",
    "site_logo_url": None,
    "site_logo_alt": None,
    "hero_title": "新竹高中班聯會",
    "hero_subtitle": None,
    "hero_image_url": None,
    "hero_image_alt": None,
    "about_title": "關於班聯會",
    "about_body_md": "新竹高中班聯會是由學生組成的自治組織，負責整合班級意見、推動公共服務，並維護校園公共參與。",
    "mission_md": "我們希望讓學生的聲音被聽見，也讓制度、活動與公共資訊更透明。",
    "history_md": None,
    "support_md": "若使用平台時遇到問題，請先查看最新公告；仍需要協助時，請透過下方聯絡資訊與管理團隊聯繫。",
    "error_report_md": "回報錯誤時，請提供發生時間、操作步驟與畫面；請勿在公開內容中填寫密碼或其他敏感資料。",
    "contact_md": None,
    "terms_md": None,
    "developer_team_md": None,
    "system_info_md": """## 需要協助嗎？

若使用平台時遇到問題，請先查看最新公告；仍需要協助時，請透過聯絡資訊與管理團隊聯繫。

## 錯誤回報

回報錯誤時，請提供發生時間、操作步驟與畫面；請勿在公開內容中填寫密碼或其他敏感資料。""",
    "cta_label": "查看平台連結",
    "cta_href": "/links",
    "public_database_label": "公開資料庫",
    "public_database_description": "查詢公開法規、公文與治理資料。",
    "theme_config": {},
    "homepage_blocks": {},
    "custom_css": None,
    "seo_title": None,
    "seo_description": None,
}


class InvalidPublicLinkSchedule(ValueError):
    """公開連結的啟用時間區間不合法。"""


def _is_link_schedule_active(
    starts_at: datetime | None,
    ends_at: datetime | None,
    *,
    now: datetime,
) -> bool:
    starts_at = _with_utc_timezone(starts_at)
    ends_at = _with_utc_timezone(ends_at)
    now = _with_utc_timezone(now) or now
    return (starts_at is None or starts_at <= now) and (ends_at is None or ends_at > now)


def _with_utc_timezone(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value


# custom_css 會被注入公開首頁的 <style>，先清除已知 HTML/CSS 執行向量。
_CSS_DANGER_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"<\s*/?\s*(?:style|script|iframe|svg|img|object|embed|link|meta)\b[^>]*>?",
        re.I,
    ),
    re.compile(r"<!--|--!?>"),
    re.compile(r"@import\b[^;]*;?", re.I),
    re.compile(r"expression\s*\(", re.I),
    re.compile(r"(?:javascript|vbscript|behavior|-moz-binding)\s*:", re.I),
    re.compile(r"url\(\s*['\"]?\s*(?:javascript|vbscript|data\s*:\s*text/html)[^)]*\)", re.I),
)


def sanitize_css(raw: str | None) -> str | None:
    """中和 custom_css 中常見的標籤逃逸與 CSS 執行片段。"""
    if not raw:
        return raw
    cleaned = raw
    for pattern in _CSS_DANGER_PATTERNS:
        cleaned = pattern.sub("", cleaned)
    return cleaned


async def get_settings(db: AsyncSession) -> PublicSiteSettings:
    result = await db.execute(select(PublicSiteSettings).order_by(PublicSiteSettings.created_at))
    settings = result.scalars().first()
    if settings:
        return settings
    settings = PublicSiteSettings(**DEFAULT_SETTINGS)
    db.add(settings)
    await db.flush()
    return settings


async def update_settings(db: AsyncSession, data: PublicSiteSettingsUpdate) -> PublicSiteSettings:
    settings = await get_settings(db)
    updates = apply_updates(settings, data)
    if "custom_css" in updates:
        settings.custom_css = sanitize_css(settings.custom_css)
    await db.flush()
    return settings


async def list_link_categories(
    db: AsyncSession, active_only: bool = False
) -> list[PublicLinkCategory]:
    stmt = select(PublicLinkCategory).order_by(
        PublicLinkCategory.sort_order, PublicLinkCategory.title
    )
    if active_only:
        stmt = stmt.where(PublicLinkCategory.is_active.is_(True))
    return list((await db.execute(stmt)).scalars().all())


async def create_link_category(
    db: AsyncSession, data: PublicLinkCategoryCreate
) -> PublicLinkCategory:
    category = PublicLinkCategory(**data.model_dump())
    db.add(category)
    await db.flush()
    return category


async def update_link_category(
    db: AsyncSession, category: PublicLinkCategory, data: PublicLinkCategoryUpdate
) -> PublicLinkCategory:
    apply_updates(category, data)
    await db.flush()
    return category


async def list_links(db: AsyncSession, active_only: bool = False) -> list[PublicLink]:
    stmt = (
        select(PublicLink)
        .options(selectinload(PublicLink.category))
        .order_by(PublicLink.sort_order, PublicLink.title)
    )
    if active_only:
        now = func.now()
        scheduled = or_(PublicLink.starts_at.is_not(None), PublicLink.ends_at.is_not(None))
        in_schedule = and_(
            or_(PublicLink.starts_at.is_(None), PublicLink.starts_at <= now),
            or_(PublicLink.ends_at.is_(None), PublicLink.ends_at > now),
        )
        stmt = stmt.where(
            or_(
                and_(
                    PublicLink.is_active.is_(True),
                    PublicLink.starts_at.is_(None),
                    PublicLink.ends_at.is_(None),
                ),
                and_(
                    scheduled,
                    PublicLink.schedule_paused_manually.is_(False),
                    in_schedule,
                ),
            )
        )
    return list((await db.execute(stmt)).scalars().all())


async def get_link(db: AsyncSession, link_id: uuid.UUID) -> PublicLink | None:
    result = await db.execute(
        select(PublicLink)
        .where(PublicLink.id == link_id)
        .options(selectinload(PublicLink.category))
    )
    return result.scalar_one_or_none()


async def create_link(db: AsyncSession, data: PublicLinkCreate) -> PublicLink:
    link_data = data.model_dump()
    has_schedule = data.starts_at is not None or data.ends_at is not None
    if has_schedule:
        if "schedule_paused_manually" not in data.model_fields_set and not data.is_active:
            link_data["schedule_paused_manually"] = True
        link_data["is_active"] = not link_data[
            "schedule_paused_manually"
        ] and _is_link_schedule_active(data.starts_at, data.ends_at, now=datetime.now(UTC))
    else:
        link_data["schedule_paused_manually"] = False
    link = PublicLink(**link_data)
    db.add(link)
    await db.flush()
    return await get_link(db, link.id) or link


async def update_link(db: AsyncSession, link: PublicLink, data: PublicLinkUpdate) -> PublicLink:
    updates = data.model_dump(exclude_unset=True)
    starts_at = _with_utc_timezone(updates.get("starts_at", link.starts_at))
    ends_at = _with_utc_timezone(updates.get("ends_at", link.ends_at))
    if starts_at is not None and ends_at is not None and ends_at <= starts_at:
        raise InvalidPublicLinkSchedule("停用時間必須晚於啟用時間")
    apply_updates(link, data)
    has_schedule = starts_at is not None or ends_at is not None
    if has_schedule:
        if (
            "schedule_paused_manually" in updates
            and updates["schedule_paused_manually"] is not None
        ):
            link.schedule_paused_manually = updates["schedule_paused_manually"]
        elif "is_active" in updates:
            link.schedule_paused_manually = not updates["is_active"]
        link.is_active = not link.schedule_paused_manually and _is_link_schedule_active(
            starts_at, ends_at, now=datetime.now(UTC)
        )
    else:
        link.schedule_paused_manually = False
    await db.flush()
    return await get_link(db, link.id) or link


async def sync_scheduled_link_statuses(db: AsyncSession, *, now: datetime | None = None) -> int:
    """依排程更新連結狀態，回傳異動筆數。"""
    current = _with_utc_timezone(now or datetime.now(UTC)) or datetime.now(UTC)
    scheduled = or_(PublicLink.starts_at.is_not(None), PublicLink.ends_at.is_not(None))
    in_schedule = and_(
        or_(PublicLink.starts_at.is_(None), PublicLink.starts_at <= current),
        or_(PublicLink.ends_at.is_(None), PublicLink.ends_at > current),
    )
    outside_schedule = or_(
        and_(PublicLink.starts_at.is_not(None), PublicLink.starts_at > current),
        and_(PublicLink.ends_at.is_not(None), PublicLink.ends_at <= current),
    )
    eligible = (
        scheduled,
        PublicLink.schedule_paused_manually.is_(False),
    )
    activated = await db.execute(
        update(PublicLink)
        .where(*eligible, PublicLink.is_active.is_(False), in_schedule)
        .values(is_active=True)
    )
    deactivated = await db.execute(
        update(PublicLink)
        .where(*eligible, PublicLink.is_active.is_(True), outside_schedule)
        .values(is_active=False)
    )
    return (activated.rowcount or 0) + (deactivated.rowcount or 0)


async def reorder_links(db: AsyncSession, link_ids: list[uuid.UUID]) -> list[PublicLink]:
    links = await list_links(db)
    by_id = {link.id: link for link in links}
    if len(link_ids) != len(by_id) or set(link_ids) != set(by_id):
        raise ValueError("排序清單必須包含所有連結且不可重複")

    for sort_order, link_id in enumerate(link_ids):
        by_id[link_id].sort_order = sort_order
    await db.flush()
    return await list_links(db)


async def update_link_tree(
    db: AsyncSession, data: PublicLinkTreeUpdate
) -> tuple[list[PublicLinkCategory], list[PublicLink]]:
    categories = await list_link_categories(db)
    links = await list_links(db)
    category_ids = data.category_ids
    link_ids = [entry.id for entry in data.links]

    if len(category_ids) != len(set(category_ids)) or set(category_ids) != {
        category.id for category in categories
    }:
        raise ValueError("分類排序必須包含所有分類且不可重複")
    if len(link_ids) != len(set(link_ids)) or set(link_ids) != {link.id for link in links}:
        raise ValueError("連結樹必須包含所有連結且不可重複")

    categories_by_id = {category.id: category for category in categories}
    links_by_id = {link.id: link for link in links}
    for sort_order, category_id in enumerate(category_ids):
        categories_by_id[category_id].sort_order = sort_order

    for sort_order, entry in enumerate(data.links):
        if entry.category_id is not None and entry.category_id not in categories_by_id:
            raise ValueError("連結所屬分類不存在")
        link = links_by_id[entry.id]
        link.category_id = entry.category_id
        link.category = categories_by_id.get(entry.category_id)
        link.sort_order = sort_order

    await db.flush()
    return await list_link_categories(db), await list_links(db)


def _active_term_filter(stmt: Select[Any], on_date: date) -> Select[Any]:
    return stmt.where(
        UserPosition.start_date <= on_date,
        (UserPosition.end_date.is_(None)) | (UserPosition.end_date >= on_date),
    )


async def list_officers(
    db: AsyncSession,
    active_only: bool = True,
    featured_only: bool = False,
    org_ids: list[uuid.UUID] | None = None,
) -> list[PublicOfficerOut]:
    """公開幹部名單（混合模式）。

    預設自動列出所有「目前任期有效」的幹部；若該任期建有 PublicOfficerProfile，
    則套用覆寫（顯示名稱、稱謂、簡介、排序、精選），並可透過 is_visible=False 隱藏。
    尚未建立覆寫設定的幹部仍會以使用者/職位的預設值自動顯示。
    """
    today = local_today()
    stmt = (
        select(UserPosition)
        .join(UserPosition.user)
        .join(UserPosition.position)
        .join(Position.org)
        .options(
            selectinload(UserPosition.user),
            selectinload(UserPosition.position).selectinload(Position.org),
        )
        .order_by(Position.weight.desc(), Position.name, User.display_name)
    )
    if active_only:
        stmt = _active_term_filter(stmt, today)
    if org_ids is not None:
        stmt = stmt.where(Position.org_id.in_(org_ids))
    tenures = (await db.execute(stmt)).scalars().all()

    profiles_by_position = {
        profile.user_position_id: profile
        for profile in (await db.execute(select(PublicOfficerProfile))).scalars().all()
    }

    officers: list[PublicOfficerOut] = []
    for tenure in tenures:
        profile = profiles_by_position.get(tenure.id)
        if profile is not None and not profile.is_visible:
            continue  # 管理員手動隱藏
        if featured_only and not (profile.is_featured if profile else False):
            continue
        officers.append(_tenure_to_public_officer(tenure, profile))

    # 依覆寫排序值排序；同值時維持查詢順序（職位權重 desc → 名稱）
    officers.sort(key=lambda officer: officer.sort_order)
    return officers


async def list_officer_profiles(db: AsyncSession) -> list[PublicOfficerProfile]:
    result = await db.execute(
        select(PublicOfficerProfile)
        .options(
            selectinload(PublicOfficerProfile.user_position).selectinload(UserPosition.user),
            selectinload(PublicOfficerProfile.user_position)
            .selectinload(UserPosition.position)
            .selectinload(Position.org),
        )
        .order_by(PublicOfficerProfile.sort_order, PublicOfficerProfile.created_at)
    )
    return list(result.scalars().all())


async def get_officer_profile(
    db: AsyncSession, profile_id: uuid.UUID
) -> PublicOfficerProfile | None:
    return await db.get(PublicOfficerProfile, profile_id)


async def create_officer_profile(
    db: AsyncSession, data: PublicOfficerProfileCreate
) -> PublicOfficerProfile:
    profile = PublicOfficerProfile(**data.model_dump())
    db.add(profile)
    await db.flush()
    return profile


async def update_officer_profile(
    db: AsyncSession, profile: PublicOfficerProfile, data: PublicOfficerProfileUpdate
) -> PublicOfficerProfile:
    apply_updates(profile, data)
    await db.flush()
    return profile


async def list_officer_candidates(
    db: AsyncSession, active_only: bool = True
) -> list[PublicOfficerCandidateOut]:
    today = local_today()
    existing_result = await db.execute(select(PublicOfficerProfile.user_position_id))
    existing_ids = set(existing_result.scalars().all())
    stmt = (
        select(UserPosition)
        .join(UserPosition.user)
        .join(UserPosition.position)
        .join(Position.org)
        .options(
            selectinload(UserPosition.user),
            selectinload(UserPosition.position).selectinload(Position.org),
        )
        .order_by(Position.weight.desc(), Position.name, User.display_name)
    )
    if active_only:
        stmt = _active_term_filter(stmt, today)
    rows = (await db.execute(stmt)).scalars().all()
    return [
        PublicOfficerCandidateOut(
            user_position_id=row.id,
            user_id=row.user_id,
            display_name=row.user.display_name,
            email=row.user.email,
            show_email=row.user.show_email,
            avatar_url=row.user.avatar_url,
            org_id=row.position.org_id,
            org_name=row.position.org.name if row.position.org else "",
            position_id=row.position_id,
            position_name=row.position.name,
            start_date=row.start_date,
            end_date=row.end_date,
            has_public_profile=row.id in existing_ids,
        )
        for row in rows
    ]


def _tenure_to_public_officer(
    user_position: UserPosition, profile: PublicOfficerProfile | None
) -> PublicOfficerOut:
    user = user_position.user
    position = user_position.position
    org = position.org
    # Email 對外顯示一律以使用者 show_email 為前提；有覆寫則優先用覆寫值。
    public_email = None
    if user.show_email:
        public_email = (profile.public_email if profile else None) or user.email
    return PublicOfficerOut(
        id=user_position.id,
        profile_id=profile.id if profile else None,
        user_position_id=user_position.id,
        user_id=user.id,
        display_name=(profile.display_name_override if profile else None) or user.display_name,
        title=(profile.title_override if profile else None) or position.name,
        org_name=org.name if org else "",
        position_name=position.name,
        avatar_url=user.avatar_url,
        public_email=public_email,
        bio=profile.bio if profile else None,
        external_links=profile.external_links if profile else {},
        start_date=user_position.start_date,
        end_date=user_position.end_date,
        sort_order=profile.sort_order if profile else 0,
        is_featured=profile.is_featured if profile else False,
    )


async def list_pages(
    db: AsyncSession, published_only: bool = False, nav_only: bool = False
) -> list[PublicSitePage]:
    stmt = select(PublicSitePage).order_by(PublicSitePage.sort_order, PublicSitePage.title)
    if published_only:
        stmt = stmt.where(PublicSitePage.is_published.is_(True))
    if nav_only:
        stmt = stmt.where(PublicSitePage.show_in_nav.is_(True)).order_by(
            PublicSitePage.nav_order, PublicSitePage.title
        )
    return list((await db.execute(stmt)).scalars().all())


async def get_page_by_slug(db: AsyncSession, slug: str) -> PublicSitePage | None:
    result = await db.execute(select(PublicSitePage).where(PublicSitePage.slug == slug))
    return result.scalar_one_or_none()


async def create_page(db: AsyncSession, data: PublicSitePageCreate) -> PublicSitePage:
    page = PublicSitePage(**data.model_dump())
    db.add(page)
    await db.flush()
    return page


async def update_page(
    db: AsyncSession, page: PublicSitePage, data: PublicSitePageUpdate
) -> PublicSitePage:
    apply_updates(page, data)
    await db.flush()
    return page
