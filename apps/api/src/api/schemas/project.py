from __future__ import annotations

import uuid
from datetime import date, datetime

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from api.core.clock import TAIPEI
from api.models.project import ProjectLinkType, ProjectStatus, ProjectType


class ProjectCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    project_type: ProjectType
    description: str | None = Field(None, max_length=5000)
    location: str | None = Field(None, max_length=300)
    org_id: uuid.UUID | None = None
    owner_id: uuid.UUID | None = None
    agency_id: uuid.UUID | None = None
    # 依類型（或指定流程）帶入預設時程與步驟
    use_template: bool = True
    flow: str | None = Field(None, max_length=30, description="流程範本代號，預設依類型")
    anchor_date: date | None = Field(None, description="關鍵日；提供時依流程推算各里程碑日期")


class ProjectUpdate(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    status: ProjectStatus | None = None
    description: str | None = Field(None, max_length=5000)
    location: str | None = Field(None, max_length=300)
    org_id: uuid.UUID | None = None
    owner_id: uuid.UUID | None = None
    agency_id: uuid.UUID | None = None


class ProjectMilestoneIn(BaseModel):
    id: uuid.UUID | None = None
    label: str = Field(min_length=1, max_length=100)
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None
    repeat_daily: bool | None = None
    location: str | None = Field(None, max_length=300)

    @model_validator(mode="after")
    def _check_range(self) -> ProjectMilestoneIn:
        if self.ends_at is not None and self.starts_at is None:
            raise ValueError("設定結束時間前需先設定開始時間")
        if self.starts_at and self.ends_at and self.ends_at <= self.starts_at:
            raise ValueError("結束時間必須晚於開始時間")
        if self.repeat_daily:
            if self.starts_at is None or self.ends_at is None:
                raise ValueError("每天相同時段需設定開始與結束時間")
            start_local = self.starts_at.astimezone(TAIPEI)
            end_local = self.ends_at.astimezone(TAIPEI)
            if end_local.date() < start_local.date():
                raise ValueError("結束日期不可早於開始日期")
            if end_local.time() <= start_local.time():
                raise ValueError("每天的結束時間必須晚於開始時間")
        return self


class ProjectStepIn(BaseModel):
    id: uuid.UUID | None = None
    label: str = Field(min_length=1, max_length=200)
    action: str | None = Field(None, max_length=40)
    done: bool = False


class ProjectStepPatch(BaseModel):
    done: bool


class ProjectLinkCreate(BaseModel):
    target_type: ProjectLinkType
    target_id: uuid.UUID


class ProjectMilestoneOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    label: str
    starts_at: datetime | None
    ends_at: datetime | None
    repeat_daily: bool
    location: str | None
    calendar_entry_id: uuid.UUID | None


class ProjectStepOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    label: str
    action: str | None
    done_at: datetime | None
    # 依連結資料的實際狀態判定已完成（例如公告已發布、款項收齊）
    auto_done: bool = False


class ProjectLinkOut(BaseModel):
    id: uuid.UUID
    target_type: str
    target_id: uuid.UUID
    title: str
    href: str | None
    # 摘要數字，例如「32 份回覆」「已發布」
    detail: str | None = None


class ProjectTimelineItem(BaseModel):
    """由連結資料帶出的日期，例如問卷截止、公告發布、行事曆項目。"""

    label: str
    starts_at: datetime
    ends_at: datetime | None = None
    source_type: str
    href: str | None = None
    all_day: bool = False


class ProjectOrderStats(BaseModel):
    order_count: int
    total_amount: int
    paid_amount: int
    received_amount: int
    discount_amount: int
    unpaid_count: int
    unpaid_amount: int


class ProjectNext(BaseModel):
    milestone_label: str | None = None
    milestone_at: datetime | None = None
    step_label: str | None = None
    step_action: str | None = None


class ProjectListItem(BaseModel):
    id: uuid.UUID
    title: str
    project_type: str
    status: str
    agency_id: uuid.UUID | None
    owner_name: str | None
    steps_done: int
    steps_total: int
    next: ProjectNext
    updated_at: datetime


class ProjectOut(BaseModel):
    id: uuid.UUID
    title: str
    project_type: str
    status: str
    description: str | None
    location: str | None
    org_id: uuid.UUID | None
    owner_id: uuid.UUID | None
    owner_name: str | None
    agency_id: uuid.UUID | None
    milestones: list[ProjectMilestoneOut]
    steps: list[ProjectStepOut]
    links: list[ProjectLinkOut]
    timeline: list[ProjectTimelineItem] = []
    orders: ProjectOrderStats | None
    next: ProjectNext
    created_at: datetime
    updated_at: datetime


class ProjectCalendarSyncOut(BaseModel):
    created: int
    updated: int
    skipped: int


class ProjectTemplateMilestone(BaseModel):
    label: str
    offset_days: int
    days: int


class ProjectTemplateOut(BaseModel):
    key: str
    project_type: str
    label: str
    hint: str
    anchor_label: str
    milestones: list[ProjectTemplateMilestone]
    steps: list[ProjectStepIn]


class ProjectFlowApply(BaseModel):
    flow: str = Field(min_length=1, max_length=30)
    anchor_date: date | None = None
