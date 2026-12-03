"""網站漏洞與功能錯誤回報的請求／回應型別。"""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from api.models.security_report import (
    SecurityReportKind,
    SecurityReportSeverity,
    SecurityReportStatus,
)


class SecurityReportCreate(BaseModel):
    """公開回報表單；所有欄位都有長度上限，避免匿名請求塞入過大內容。"""

    model_config = ConfigDict(str_strip_whitespace=True)

    kind: SecurityReportKind = SecurityReportKind.BUG
    severity: SecurityReportSeverity = SecurityReportSeverity.MEDIUM
    title: str = Field(min_length=2, max_length=200)
    description: str = Field(min_length=10, max_length=5000)
    steps_to_reproduce: str | None = Field(default=None, max_length=5000)
    page_url: str | None = Field(default=None, max_length=500)
    contact_name: str | None = Field(default=None, max_length=100)
    contact_email: EmailStr | None = None


class SecurityReportUpdate(BaseModel):
    """後台處理回報；未提供的欄位維持原值。"""

    model_config = ConfigDict(str_strip_whitespace=True)

    status: SecurityReportStatus | None = None
    severity: SecurityReportSeverity | None = None
    resolution_note: str | None = Field(default=None, max_length=5000)


class SecurityReportOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    reference_code: str
    kind: SecurityReportKind
    severity: SecurityReportSeverity
    status: SecurityReportStatus
    title: str
    description: str
    steps_to_reproduce: str | None
    page_url: str | None
    contact_name: str | None
    contact_email: str | None
    reporter_user_id: uuid.UUID | None
    handled_by: uuid.UUID | None
    resolution_note: str | None
    resolved_at: datetime | None
    created_at: datetime
    updated_at: datetime


class SecurityReportOptionOut(BaseModel):
    value: str
    label: str


class SecurityReportFormOut(BaseModel):
    """公開表單的固定選項，同時用來建立 CSRF cookie。"""

    kinds: list[SecurityReportOptionOut]
    severities: list[SecurityReportOptionOut]


__all__ = [
    "SecurityReportCreate",
    "SecurityReportFormOut",
    "SecurityReportOptionOut",
    "SecurityReportOut",
    "SecurityReportUpdate",
]
