"""公開網站漏洞與功能錯誤回報紀錄。"""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import DateTime, ForeignKey, Index, String, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from api.core.database import Base
from api.models.base import TimestampMixin


class SecurityReportKind(StrEnum):
    VULNERABILITY = "vulnerability"
    BUG = "bug"
    OTHER = "other"


class SecurityReportSeverity(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    CRITICAL = "critical"


class SecurityReportStatus(StrEnum):
    NEW = "new"
    TRIAGED = "triaged"
    RESOLVED = "resolved"
    CLOSED = "closed"


class SecurityReport(Base, TimestampMixin):
    """任何人（含未登入訪客）送出的網站問題回報。

    回報人可匿名，僅在自願提供時保存聯絡方式；處理狀態由具 site:manage
    權限的資訊幹部更新。
    """

    __tablename__ = "security_reports"
    __table_args__ = (
        Index("ix_security_reports_status_created", "status", "created_at"),
        Index("ix_security_reports_kind_severity", "kind", "severity"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    reference_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    kind: Mapped[str] = mapped_column(String(20), nullable=False, default=SecurityReportKind.BUG)
    severity: Mapped[str] = mapped_column(
        String(20), nullable=False, default=SecurityReportSeverity.MEDIUM
    )
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default=SecurityReportStatus.NEW
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    steps_to_reproduce: Mapped[str | None] = mapped_column(Text, nullable=True)
    page_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    contact_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    contact_email: Mapped[str | None] = mapped_column(String(254), nullable=True)
    reporter_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    handled_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    resolution_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


__all__ = [
    "SecurityReport",
    "SecurityReportKind",
    "SecurityReportSeverity",
    "SecurityReportStatus",
]
