"""活動與事情工作台：時程、步驟與跨模組連結。"""

from __future__ import annotations

import enum
import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from api.core.database import Base
from api.models.base import TimestampMixin

if TYPE_CHECKING:
    from api.models.user import User


class ProjectType(enum.StrEnum):
    SALE = "sale"  # 商品販售
    REGISTRATION = "registration"  # 活動報名
    RECRUITMENT = "recruitment"  # 幹部招募
    MEETING = "meeting"  # 會議
    GENERAL = "general"  # 一般事務


class ProjectStatus(enum.StrEnum):
    PLANNING = "planning"
    ACTIVE = "active"
    COMPLETED = "completed"
    CANCELED = "canceled"


class ProjectLinkType(enum.StrEnum):
    PRODUCT_CATEGORY = "product_category"
    SURVEY = "survey"
    ANNOUNCEMENT = "announcement"
    DOCUMENT = "document"
    BUDGET_NODE = "budget_node"
    EMAIL_MESSAGE = "email_message"
    AGENCY_ENTRY = "agency_entry"


class Project(Base, TimestampMixin):
    __tablename__ = "projects"
    __table_args__ = (Index("ix_projects_active_status", "is_active", "status"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    project_type: Mapped[str] = mapped_column(String(20), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default=ProjectStatus.PLANNING)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    location: Mapped[str | None] = mapped_column(String(300), nullable=True)
    org_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("orgs.id", ondelete="SET NULL"), nullable=True, index=True
    )
    owner_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    # 里程碑同步到此機關的行事曆
    agency_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("agency_profiles.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )

    owner: Mapped[User | None] = relationship("User", foreign_keys=[owner_id])
    milestones: Mapped[list[ProjectMilestone]] = relationship(
        "ProjectMilestone",
        back_populates="project",
        cascade="all, delete-orphan",
        order_by="ProjectMilestone.sort_order",
    )
    steps: Mapped[list[ProjectStep]] = relationship(
        "ProjectStep",
        back_populates="project",
        cascade="all, delete-orphan",
        order_by="ProjectStep.sort_order",
    )
    links: Mapped[list[ProjectLink]] = relationship(
        "ProjectLink",
        back_populates="project",
        cascade="all, delete-orphan",
        order_by="ProjectLink.created_at",
    )


class ProjectMilestone(Base, TimestampMixin):
    __tablename__ = "project_milestones"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    starts_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    repeat_daily: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    location: Mapped[str | None] = mapped_column(String(300), nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    calendar_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("agency_entries.id", ondelete="SET NULL"), nullable=True
    )

    project: Mapped[Project] = relationship("Project", back_populates="milestones")


class ProjectStep(Base, TimestampMixin):
    __tablename__ = "project_steps"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    label: Mapped[str] = mapped_column(String(200), nullable=False)
    # 對應前端捷徑（如 survey_email、payment_reminder）；None 為一般待辦
    action: Mapped[str | None] = mapped_column(String(40), nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    done_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    project: Mapped[Project] = relationship("Project", back_populates="steps")


class ProjectLink(Base, TimestampMixin):
    __tablename__ = "project_links"
    __table_args__ = (
        Index("uq_project_links_target", "project_id", "target_type", "target_id", unique=True),
        Index("ix_project_links_lookup", "target_type", "target_id"),
        # 一個商品分類只屬於一個活動，訂單才能明確歸屬
        Index(
            "uq_project_links_category_owner",
            "target_id",
            unique=True,
            postgresql_where=text("target_type = 'product_category'"),
            sqlite_where=text("target_type = 'product_category'"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    target_type: Mapped[str] = mapped_column(String(30), nullable=False)
    target_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)

    project: Mapped[Project] = relationship("Project", back_populates="links")


__all__ = [
    "Project",
    "ProjectLink",
    "ProjectLinkType",
    "ProjectMilestone",
    "ProjectStatus",
    "ProjectStep",
    "ProjectType",
]
