from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from api.models.project import ProjectLinkType, ProjectStatus, ProjectType


class ProjectCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    project_type: ProjectType
    description: str | None = Field(None, max_length=5000)
    location: str | None = Field(None, max_length=300)
    org_id: uuid.UUID | None = None
    owner_id: uuid.UUID | None = None
    agency_id: uuid.UUID | None = None
    # 依類型帶入預設時程與步驟
    use_template: bool = True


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
    location: str | None = Field(None, max_length=300)

    @model_validator(mode="after")
    def _check_range(self) -> ProjectMilestoneIn:
        if self.ends_at is not None and self.starts_at is None:
            raise ValueError("設定結束時間前需先設定開始時間")
        if self.starts_at and self.ends_at and self.ends_at <= self.starts_at:
            raise ValueError("結束時間必須晚於開始時間")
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
    location: str | None
    calendar_entry_id: uuid.UUID | None


class ProjectStepOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    label: str
    action: str | None
    done_at: datetime | None


class ProjectLinkOut(BaseModel):
    id: uuid.UUID
    target_type: str
    target_id: uuid.UUID
    title: str
    href: str | None
    # 摘要數字，例如「32 份回覆」「已發布」
    detail: str | None = None


class ProjectOrderStats(BaseModel):
    order_count: int
    total_amount: int
    paid_amount: int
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
    orders: ProjectOrderStats | None
    next: ProjectNext
    created_at: datetime
    updated_at: datetime


class ProjectCalendarSyncOut(BaseModel):
    created: int
    updated: int
    skipped: int


class ProjectTemplateOut(BaseModel):
    project_type: str
    label: str
    milestones: list[str]
    steps: list[ProjectStepIn]
