"""Content-free checkpoints for audit records removed under a data-retention request."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, Index, String
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from api.core.database import Base


class AuditLogRedaction(Base):
    """Preserve a verified chain link after deleting an audit record's identifying payload."""

    __tablename__ = "audit_log_redactions"
    __table_args__ = (Index("ix_audit_log_redactions_created_id", "created_at", "id"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    prev_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    self_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    certificate: Mapped[str] = mapped_column(String(128), nullable=False)


__all__ = ["AuditLogRedaction"]
