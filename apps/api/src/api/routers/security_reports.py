"""公開網站漏洞／Bug 回報與後台處理路由。"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from api.core.database import get_db
from api.core.permission_codes import PermissionCode
from api.dependencies.auth import get_optional_user
from api.dependencies.permissions import require_any
from api.models.security_report import SecurityReportStatus
from api.models.user import User
from api.schemas.security_report import (
    SecurityReportCreate,
    SecurityReportFormOut,
    SecurityReportOut,
    SecurityReportUpdate,
)
from api.services import audit as audit_svc
from api.services import security_report as report_svc

router = APIRouter(prefix="/security-reports", tags=["網站回報"])

DbDep = Annotated[AsyncSession, Depends(get_db)]
OptionalUser = Annotated[User | None, Depends(get_optional_user)]
ReportManagerUser = Annotated[
    User,
    Depends(
        require_any(
            PermissionCode.SITE_MANAGE,
            PermissionCode.ADMIN_ALL,
        )
    ),
]


@router.get(
    "/form",
    response_model=SecurityReportFormOut,
    summary="取得網站回報表單選項",
)
async def get_report_form() -> SecurityReportFormOut:
    return SecurityReportFormOut(**report_svc.form_options())


@router.post(
    "/submit",
    response_model=SecurityReportOut,
    status_code=status.HTTP_201_CREATED,
    summary="送出網站漏洞或功能錯誤回報",
)
async def submit_report(
    body: SecurityReportCreate,
    db: DbDep,
    viewer: OptionalUser,
) -> SecurityReportOut:
    report = await report_svc.create_report(db, body, viewer.id if viewer else None)
    return SecurityReportOut.model_validate(report)


@router.get(
    "/admin",
    response_model=list[SecurityReportOut],
    summary="列出網站回報",
)
async def list_reports(
    db: DbDep,
    _: ReportManagerUser,
    status_filter: SecurityReportStatus | None = Query(None, alias="status"),
) -> list[SecurityReportOut]:
    reports = await report_svc.list_reports(db, status_filter.value if status_filter else None)
    return [SecurityReportOut.model_validate(report) for report in reports]


@router.patch(
    "/admin/{report_id}",
    response_model=SecurityReportOut,
    summary="更新網站回報處理狀態",
)
async def update_report(
    report_id: uuid.UUID,
    body: SecurityReportUpdate,
    db: DbDep,
    user: ReportManagerUser,
) -> SecurityReportOut:
    report = await report_svc.get_report(db, report_id)
    if report is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="找不到此回報")
    report = await report_svc.update_report(db, report, body, user.id)
    await audit_svc.record(
        db,
        entity_type="security_report",
        entity_id=str(report.id),
        action="security_report.update",
        actor_id=str(user.id),
        actor_email=user.email,
        meta=body.model_dump(exclude_unset=True, mode="json"),
        summary=f"更新網站回報 {report.reference_code}",
    )
    return SecurityReportOut.model_validate(report)
