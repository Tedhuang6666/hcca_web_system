"""自治機關專頁 schema。"""

from __future__ import annotations

import uuid
from datetime import date, datetime, time
from typing import Literal
from urllib.parse import urlsplit

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)

from api.models.agency import AgencyBranch

AgencyEntryKind = Literal[
    "document",
    "policy",
    "achievement",
    "session",
    "bill",
    "committee",
    "finance",
    "procedure",
    "decision",
    "meeting",
    "proposal",
    "rights",
    "event",
    "template",
]
AgencyEntryStatus = Literal[
    "planned",
    "in_progress",
    "completed",
    "under_review",
    "passed",
    "rejected",
    "withdrawn",
    "decided",
    "dismissed",
    "adopted",
    "tracking",
]
CalendarEmphasisAudience = Literal["none", "all", "agency_members"]

# 各機關可用的公開項目；document（文件公開）與 event（重要日程）為共通項目。
_COMMON_KINDS = frozenset({"document", "event"})
BRANCH_ENTRY_KINDS: dict[AgencyBranch, frozenset[str]] = {
    AgencyBranch.EXECUTIVE: _COMMON_KINDS | {"policy", "achievement"},
    AgencyBranch.LEGISLATIVE: _COMMON_KINDS | {"session", "bill", "committee", "finance"},
    AgencyBranch.JUDICIAL: _COMMON_KINDS | {"procedure", "template", "decision"},
    AgencyBranch.DELEGATION: _COMMON_KINDS | {"meeting", "proposal", "rights"},
    AgencyBranch.ELECTION: _COMMON_KINDS | {"meeting"},
}

_SLUG = r"^[a-z0-9][a-z0-9-]*$"
# 只接受 Google 的公開 iCal 網址；伺服器會請求這個網址，不能開放任意位址。
GOOGLE_ICS_URL_PATTERN = (
    r"^https://calendar\.google\.com/calendar/ical/[A-Za-z0-9%._@-]+/public/basic\.ics$"
)
# 與 /agencies 底下固定路徑相撞的 slug
RESERVED_SLUGS = frozenset({"manage", "calendar", "council-proposals"})


def _check_slug(value: str | None) -> str | None:
    if value in RESERVED_SLUGS:
        raise ValueError("此 slug 為系統保留字")
    return value


_URL = r"^(https?://|/)"


class AgencyProfileCreate(BaseModel):
    slug: str = Field(..., min_length=1, max_length=40, pattern=_SLUG)
    branch: AgencyBranch
    name: str = Field(..., min_length=1, max_length=100)
    org_id: uuid.UUID | None = None
    tagline: str | None = Field(None, max_length=200)
    intro_md: str = ""
    sort_order: int = 0

    _slug = field_validator("slug")(_check_slug)


class AgencyProfileUpdate(BaseModel):
    """機關維護者可改的內容欄位。"""

    name: str | None = Field(None, min_length=1, max_length=100)
    tagline: str | None = Field(None, max_length=200)
    intro_md: str | None = None
    mandate_md: str | None = None
    contact_md: str | None = None
    google_calendar_ics_url: str | None = Field(
        None, max_length=500, pattern=GOOGLE_ICS_URL_PATTERN
    )
    is_published: bool | None = None


class AgencyProfileAdminUpdate(AgencyProfileUpdate):
    """只有網站管理員可改的結構欄位。"""

    slug: str | None = Field(None, min_length=1, max_length=40, pattern=_SLUG)
    org_id: uuid.UUID | None = None
    sort_order: int | None = None

    _slug = field_validator("slug")(_check_slug)


class AgencyProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    slug: str
    branch: AgencyBranch
    name: str
    tagline: str | None
    org_id: uuid.UUID | None
    intro_md: str
    mandate_md: str | None
    contact_md: str | None
    google_calendar_ics_url: str | None
    is_published: bool
    sort_order: int
    updated_at: datetime


class AgencyManageOut(AgencyProfileOut):
    org_name: str | None = None
    # 是否可改 slug／維護組織等結構欄位
    can_admin: bool = False


class CalendarTopicLink(BaseModel):
    label: str = Field(..., min_length=1, max_length=100)
    url: str = Field(..., max_length=500, pattern=r"^(https?://|/)")

    @field_validator("url")
    @classmethod
    def safe_url(cls, value: str) -> str:
        if "\\" in value or any(char.isspace() or ord(char) < 32 for char in value):
            raise ValueError("連結格式不正確")
        if value.startswith("/"):
            if value.startswith("//"):
                raise ValueError("連結格式不正確")
            return value
        parsed = urlsplit(value)
        if not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("連結格式不正確")
        return value


class AgencyCalendarTopicCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    links: list[CalendarTopicLink] = Field(default_factory=list, max_length=20)
    project_id: uuid.UUID | None = Field(None, description="對應的活動；未指定時以同名活動對應")
    # 關閉時主題下的日程只列入活動時程，不出現在網站行事曆與機關頁
    is_public: bool = True


class AgencyCalendarTopicOut(AgencyCalendarTopicCreate):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    agency_id: uuid.UUID


class AgencyEntryTimeSlot(BaseModel):
    start_time: time
    end_time: time

    @model_validator(mode="after")
    def validate_range(self) -> AgencyEntryTimeSlot:
        if any(value.second or value.microsecond for value in (self.start_time, self.end_time)):
            raise ValueError("時段時間請設定到分鐘")
        if self.end_time <= self.start_time:
            raise ValueError("時段結束時間必須晚於開始時間")
        return self


class AgencyEntryBase(BaseModel):
    kind: AgencyEntryKind
    title: str = Field(..., min_length=1, max_length=200)
    reference_no: str | None = Field(None, max_length=60)
    status: AgencyEntryStatus | None = None
    summary: str | None = None
    body_md: str | None = None
    outcome_md: str | None = None
    occurred_on: date | None = None
    end_on: date | None = None
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None
    time_slots: list[AgencyEntryTimeSlot] = Field(default_factory=list, max_length=10)
    location: str | None = Field(None, max_length=500)
    topic_id: uuid.UUID | None = None
    repeat_rule: Literal["monthly_date", "monthly_weekday"] | None = None
    repeat_until: date | None = None
    link_url: str | None = Field(None, max_length=500, pattern=_URL)
    show_on_calendar: bool = False
    show_in_ticker: bool = True
    emphasis_audience: CalendarEmphasisAudience = "none"
    is_published: bool = False
    sort_order: int = 0


class AgencyEntryCreate(AgencyEntryBase):
    pass


class AgencyEntryUpdate(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    reference_no: str | None = Field(None, max_length=60)
    status: AgencyEntryStatus | None = None
    summary: str | None = None
    body_md: str | None = None
    outcome_md: str | None = None
    occurred_on: date | None = None
    end_on: date | None = None
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None
    time_slots: list[AgencyEntryTimeSlot] | None = Field(None, max_length=10)
    location: str | None = Field(None, max_length=500)
    topic_id: uuid.UUID | None = None
    repeat_rule: Literal["monthly_date", "monthly_weekday"] | None = None
    repeat_until: date | None = None
    link_url: str | None = Field(None, max_length=500, pattern=_URL)
    show_on_calendar: bool | None = None
    show_in_ticker: bool | None = None
    emphasis_audience: CalendarEmphasisAudience | None = None
    is_published: bool | None = None
    sort_order: int | None = None


class AgencyEntryOut(AgencyEntryBase):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    agency_id: uuid.UUID
    excluded_dates: list[str] = Field(default_factory=list)
    parent_entry_id: uuid.UUID | None = None
    updated_at: datetime


class AgencyListItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    slug: str
    branch: AgencyBranch
    name: str
    tagline: str | None


class AgencyLinkedRecord(BaseModel):
    """既有流程的公開案件：受理後的議案（含提案人）、已公布的評議結果（不含聲請人）。"""

    id: uuid.UUID
    reference_no: str
    title: str
    category: str
    status: str
    proposer_name: str | None = None
    summary: str | None
    submitted_at: datetime
    decided_at: datetime | None


class CouncilProposalPublicOut(BaseModel):
    """議案公開內容；不含聯絡人與 email。"""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    serial_number: str
    case_type: str
    kind: str | None
    title: str
    status: str
    proposer_name: str
    co_sponsors: str | None
    summary: str
    legal_basis: str | None
    proposal_text: str
    rationale: str
    expected_effect: str | None
    created_at: datetime
    decided_at: datetime | None


class CalendarEventOut(BaseModel):
    """首頁行事曆的一筆活動；全天活動只有 date，有時段者另帶 starts_at／ends_at。"""

    id: str
    source: Literal["agency", "google", "survey"]
    date: date
    end_date: date | None = None
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    time_slots: list[AgencyEntryTimeSlot] = Field(default_factory=list)
    show_in_ticker: bool = True
    emphasis_audience: CalendarEmphasisAudience = "none"
    title: str
    summary: str | None = None
    location: str | None = None
    url: str | None = None
    source_name: str
    branch: AgencyBranch | None = None
    topic_name: str | None = None
    related_links: list[CalendarTopicLink] = Field(default_factory=list)
    agency_id: uuid.UUID | None = None
    google_uid: str | None = None
    google_original_start: str | None = None


class GoogleCalendarEventReference(BaseModel):
    uid: str = Field(..., min_length=1, max_length=500)
    original_start: str = Field(..., min_length=1, max_length=40)
    current_date: date


class GoogleCalendarEventUpdate(GoogleCalendarEventReference):
    etag: str = Field(..., min_length=1, max_length=500)
    date: date
    end_date: date | None = None
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None
    title: str = Field(..., min_length=1, max_length=200)
    summary: str | None = None
    location: str | None = Field(None, max_length=500)


class GoogleCalendarEventOut(BaseModel):
    etag: str
    title: str
    date: date
    end_date: date | None = None
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None
    summary: str | None = None
    location: str | None = None


class AgencyPublicMemberOut(BaseModel):
    """公開機關名冊只提供姓名、職位與所屬組織。"""

    model_config = ConfigDict(from_attributes=True)

    display_name: str
    title: str
    org_name: str


class AgencyActivityItem(BaseModel):
    id: uuid.UUID
    title: str
    project_type: str
    status: str
    starts_on: date | None
    ends_on: date | None
    next_on: date | None
    next_title: str | None
    next_starts_at: datetime | None
    upcoming_count: int
    total_count: int


class AgencyPublicOut(BaseModel):
    agency: AgencyProfileOut
    # 機關自己的項目；屬於活動的日程改列在活動頁
    entries: list[AgencyEntryOut]
    members: list[AgencyPublicMemberOut]
    linked_records: list[AgencyLinkedRecord]
    # 公開主題名稱，標示機關日程的分類
    topic_names: dict[uuid.UUID, str] = Field(default_factory=dict)
    activities: list[AgencyActivityItem] = Field(default_factory=list)


class AgencyActivityOut(BaseModel):
    agency: AgencyListItem
    activity: AgencyActivityItem
    description: str | None
    location: str | None
    entries: list[AgencyEntryOut]
