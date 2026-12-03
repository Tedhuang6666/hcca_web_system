"""網站漏洞／Bug 回報的業務邏輯與資訊幹部通知。"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.core.clock import local_today
from api.core.permission_codes import PermissionCode
from api.models.org import Org, Permission, Position, UserPosition
from api.models.security_report import (
    SecurityReport,
    SecurityReportKind,
    SecurityReportSeverity,
    SecurityReportStatus,
)
from api.models.user import User
from api.schemas.security_report import SecurityReportCreate, SecurityReportUpdate
from api.services.notification import notify_users
from api.services.permission import active_tenure_filter

KIND_LABELS: dict[str, str] = {
    SecurityReportKind.VULNERABILITY.value: "安全漏洞",
    SecurityReportKind.BUG.value: "功能錯誤",
    SecurityReportKind.OTHER.value: "其他問題",
}

SEVERITY_LABELS: dict[str, str] = {
    SecurityReportSeverity.LOW.value: "低",
    SecurityReportSeverity.MEDIUM.value: "中",
    SecurityReportSeverity.HIGH.value: "高",
    SecurityReportSeverity.CRITICAL.value: "重大",
}

STATUS_LABELS: dict[str, str] = {
    SecurityReportStatus.NEW.value: "待處理",
    SecurityReportStatus.TRIAGED.value: "已分類",
    SecurityReportStatus.RESOLVED.value: "已解決",
    SecurityReportStatus.CLOSED.value: "已關閉",
}

IT_DEPARTMENT_NAME = "資訊部"


def _reference_code() -> str:
    return f"SR-{datetime.now(UTC):%Y%m%d}-{uuid.uuid4().hex[:8].upper()}"


def _form_options(labels: dict[str, str]) -> list[dict[str, str]]:
    return [{"value": value, "label": label} for value, label in labels.items()]


def form_options() -> dict[str, list[dict[str, str]]]:
    return {
        "kinds": _form_options(KIND_LABELS),
        "severities": _form_options(SEVERITY_LABELS),
    }


async def resolve_it_cadre_user_ids(db: AsyncSession) -> list[uuid.UUID]:
    """找出應收到回報通知的資訊幹部。

    以「資訊部現任成員」為主；另外納入目前持有 site:manage／admin:all 的
    帳號與超級管理員，避免組織尚未建立或職位漏設時沒人收到通知。
    """

    today = local_today()
    department_org_ids = select(Org.id).where(
        Org.name == IT_DEPARTMENT_NAME,
        Org.is_active.is_(True),
    )
    manager_position_ids = select(Permission.position_id).where(
        Permission.code.in_([PermissionCode.SITE_MANAGE.value, PermissionCode.ADMIN_ALL.value])
    )
    stmt = (
        select(UserPosition.user_id)
        .join(Position, UserPosition.position_id == Position.id)
        .join(User, User.id == UserPosition.user_id)
        .where(
            User.is_active.is_(True),
            *active_tenure_filter(today),
            or_(
                Position.org_id.in_(department_org_ids),
                Position.id.in_(manager_position_ids),
            ),
        )
        .distinct()
    )
    user_ids = set((await db.scalars(stmt)).all())
    superuser_ids = await db.scalars(
        select(User.id).where(User.is_active.is_(True), User.is_superuser.is_(True))
    )
    user_ids.update(superuser_ids)
    return list(user_ids)


async def create_report(
    db: AsyncSession,
    body: SecurityReportCreate,
    reporter_user_id: uuid.UUID | None,
) -> SecurityReport:
    report = SecurityReport(
        reference_code=_reference_code(),
        kind=body.kind.value,
        severity=body.severity.value,
        status=SecurityReportStatus.NEW.value,
        title=body.title,
        description=body.description,
        steps_to_reproduce=body.steps_to_reproduce or None,
        page_url=body.page_url or None,
        contact_name=body.contact_name or None,
        contact_email=str(body.contact_email) if body.contact_email else None,
        reporter_user_id=reporter_user_id,
    )
    db.add(report)
    await db.flush()

    recipients = await resolve_it_cadre_user_ids(db)
    if recipients:
        await notify_users(
            db,
            user_ids=recipients,
            type="security_report",
            title=f"新的網站回報：{report.title}",
            body=(
                f"{KIND_LABELS.get(report.kind, report.kind)}／"
                f"嚴重度 {SEVERITY_LABELS.get(report.severity, report.severity)}"
                f"（{report.reference_code}）"
            ),
            link="/admin/security-reports",
            related_id=report.id,
        )
    return report


async def list_reports(db: AsyncSession, status: str | None = None) -> list[SecurityReport]:
    stmt = select(SecurityReport).order_by(SecurityReport.created_at.desc())
    if status:
        stmt = stmt.where(SecurityReport.status == status)
    return list((await db.execute(stmt)).scalars().all())


async def get_report(db: AsyncSession, report_id: uuid.UUID) -> SecurityReport | None:
    return await db.get(SecurityReport, report_id)


async def update_report(
    db: AsyncSession,
    report: SecurityReport,
    body: SecurityReportUpdate,
    handled_by: uuid.UUID,
) -> SecurityReport:
    values = body.model_dump(exclude_unset=True)
    next_status = values.get("status")
    for key, value in values.items():
        if key in {"status", "severity"} and value is None:
            continue
        setattr(report, key, value.value if hasattr(value, "value") else value)

    if next_status is not None:
        report.handled_by = handled_by
        if next_status == SecurityReportStatus.RESOLVED:
            report.resolved_at = datetime.now(UTC)
        else:
            report.resolved_at = None

    await db.flush()
    return report


__all__ = [
    "KIND_LABELS",
    "SEVERITY_LABELS",
    "STATUS_LABELS",
    "create_report",
    "form_options",
    "get_report",
    "list_reports",
    "resolve_it_cadre_user_ids",
    "update_report",
]
