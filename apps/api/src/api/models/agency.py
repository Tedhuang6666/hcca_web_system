"""自治機關專頁 ORM 模型：學生會、學生議會、評議委員會、學生代表團。"""

from __future__ import annotations

import enum
import uuid
from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from api.core.database import Base
from api.core.field_crypto import decrypt_field, encrypt_field
from api.models.base import TimestampMixin
from api.models.types import JSONList


class AgencyBranch(enum.StrEnum):
    """機關性質；決定公開頁版型與可用的公開項目類型。"""

    EXECUTIVE = "executive"
    LEGISLATIVE = "legislative"
    JUDICIAL = "judicial"
    DELEGATION = "delegation"
    ELECTION = "election"


class AgencyProfile(Base, TimestampMixin):
    """機關專頁，由 org_id 指定的組織成員維護。"""

    __tablename__ = "agency_profiles"
    __table_args__ = (
        UniqueConstraint("slug", name="uq_agency_profiles_slug"),
        Index("ix_agency_profiles_published_sort", "is_published", "sort_order"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(40), nullable=False)
    branch: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    tagline: Mapped[str | None] = mapped_column(String(200), nullable=True)
    org_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("orgs.id", ondelete="SET NULL"), nullable=True, index=True
    )
    intro_md: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    # 職權與法源、組織架構說明
    mandate_md: Mapped[str | None] = mapped_column(Text, nullable=True)
    contact_md: Mapped[str | None] = mapped_column(Text, nullable=True)
    # 公開 Google 日曆的 iCal 網址；首頁行事曆會讀入其中的活動
    google_calendar_ics_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    is_published: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")

    entries: Mapped[list[AgencyEntry]] = relationship(
        "AgencyEntry", back_populates="agency", cascade="all, delete-orphan", passive_deletes=True
    )


class AgencyCalendarTopic(Base, TimestampMixin):
    """Shared context and links for a group of agency dates."""

    __tablename__ = "agency_calendar_topics"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    agency_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("agency_profiles.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    # 主題下的日程自動列入此活動的時程；未指定時以同名活動對應
    project_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("projects.id", ondelete="SET NULL"), nullable=True
    )
    # 關閉時主題下的日程只給內部活動時程使用，不公開到網站
    is_public: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    links: Mapped[list[dict[str, str]]] = mapped_column(
        JSONList, nullable=False, default=list, server_default="[]"
    )


class UserGoogleCalendarConfig(Base, TimestampMixin):
    """A user's separately authorized Calendar credentials, encrypted at rest."""

    __tablename__ = "user_google_calendar_configs"
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    access_token_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    refresh_token_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    token_expiry: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    authorized_email: Mapped[str | None] = mapped_column(String(254), nullable=True)

    @property
    def access_token(self) -> str | None:
        return decrypt_field(self.access_token_enc)

    @access_token.setter
    def access_token(self, value: str | None) -> None:
        self.access_token_enc = encrypt_field(value)

    @property
    def refresh_token(self) -> str | None:
        return decrypt_field(self.refresh_token_enc)

    @refresh_token.setter
    def refresh_token(self, value: str | None) -> None:
        self.refresh_token_enc = encrypt_field(value)


class AgencyEntry(Base, TimestampMixin):
    """機關公開項目：政策、成果、議事、法案、委員會、評議結果、提案等。"""

    __tablename__ = "agency_entries"
    __table_args__ = (
        Index("ix_agency_entries_agency_kind_published", "agency_id", "kind", "is_published"),
        Index("ix_agency_entries_calendar", "show_on_calendar", "occurred_on"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    agency_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("agency_profiles.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    kind: Mapped[str] = mapped_column(String(30), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    # 案號、議案編號、字號等
    reference_no: Mapped[str | None] = mapped_column(String(60), nullable=True)
    status: Mapped[str | None] = mapped_column(String(30), nullable=True)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    body_md: Mapped[str | None] = mapped_column(Text, nullable=True)
    # 執行情形、審議結果、評議主文、校方回應
    outcome_md: Mapped[str | None] = mapped_column(Text, nullable=True)
    occurred_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    end_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    starts_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    location: Mapped[str | None] = mapped_column(String(500), nullable=True)
    topic_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("agency_calendar_topics.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    repeat_rule: Mapped[str | None] = mapped_column(String(30), nullable=True)
    repeat_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    excluded_dates: Mapped[list[str]] = mapped_column(
        JSONList, nullable=False, default=list, server_default="[]"
    )
    parent_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("agency_entries.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    # 同一天多個時段以台北本地時間儲存；舊 starts_at／ends_at 保留第一時段相容性。
    time_slots: Mapped[list[dict[str, str]]] = mapped_column(
        JSONList, nullable=False, default=list, server_default="[]"
    )
    # 附件、Google 雲端協作文件或外部連結
    link_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    # 有 occurred_on 時列入首頁行事曆
    show_on_calendar: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    show_in_ticker: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    emphasis_audience: Mapped[str] = mapped_column(
        String(20), nullable=False, default="none", server_default="none"
    )
    is_published: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")

    agency: Mapped[AgencyProfile] = relationship("AgencyProfile", back_populates="entries")
