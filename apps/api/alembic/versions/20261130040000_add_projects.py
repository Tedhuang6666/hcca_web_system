"""Add the project (activity and matter) workspace.

Revision ID: 20261130040000
Revises: 20261130030000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "20261130040000"
down_revision: str | None = "20261130030000"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_UUID = postgresql.UUID(as_uuid=True)


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    ]


def upgrade() -> None:
    op.create_table(
        "projects",
        sa.Column("id", _UUID, primary_key=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("project_type", sa.String(20), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("location", sa.String(300), nullable=True),
        sa.Column("org_id", _UUID, sa.ForeignKey("orgs.id", ondelete="SET NULL"), nullable=True),
        sa.Column("owner_id", _UUID, sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column(
            "agency_id",
            _UUID,
            sa.ForeignKey("agency_profiles.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_by_id", _UUID, sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True
        ),
        sa.Column("is_active", sa.Boolean(), server_default="true", nullable=False),
        *_timestamps(),
    )
    op.create_index("ix_projects_active_status", "projects", ["is_active", "status"])
    op.create_index("ix_projects_org_id", "projects", ["org_id"])
    op.create_index("ix_projects_owner_id", "projects", ["owner_id"])
    op.create_index("ix_projects_agency_id", "projects", ["agency_id"])

    op.create_table(
        "project_milestones",
        sa.Column("id", _UUID, primary_key=True),
        sa.Column(
            "project_id", _UUID, sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("label", sa.String(100), nullable=False),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ends_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("location", sa.String(300), nullable=True),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column(
            "calendar_entry_id",
            _UUID,
            sa.ForeignKey("agency_entries.id", ondelete="SET NULL"),
            nullable=True,
        ),
        *_timestamps(),
    )
    op.create_index("ix_project_milestones_project_id", "project_milestones", ["project_id"])

    op.create_table(
        "project_steps",
        sa.Column("id", _UUID, primary_key=True),
        sa.Column(
            "project_id", _UUID, sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("label", sa.String(200), nullable=False),
        sa.Column("action", sa.String(40), nullable=True),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("done_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "done_by_id", _UUID, sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True
        ),
        *_timestamps(),
    )
    op.create_index("ix_project_steps_project_id", "project_steps", ["project_id"])

    op.create_table(
        "project_links",
        sa.Column("id", _UUID, primary_key=True),
        sa.Column(
            "project_id", _UUID, sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("target_type", sa.String(30), nullable=False),
        sa.Column("target_id", _UUID, nullable=False),
        *_timestamps(),
    )
    op.create_index("ix_project_links_project_id", "project_links", ["project_id"])
    op.create_index("ix_project_links_lookup", "project_links", ["target_type", "target_id"])
    op.create_index(
        "uq_project_links_target",
        "project_links",
        ["project_id", "target_type", "target_id"],
        unique=True,
    )
    op.create_index(
        "uq_project_links_category_owner",
        "project_links",
        ["target_id"],
        unique=True,
        postgresql_where=sa.text("target_type = 'product_category'"),
    )


def downgrade() -> None:
    op.drop_table("project_links")
    op.drop_table("project_steps")
    op.drop_table("project_milestones")
    op.drop_table("projects")
