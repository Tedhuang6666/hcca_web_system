"""Calendar topics map to projects and can stay internal.

Revision ID: 20261201010000
Revises: 20261130050000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "20261201010000"
down_revision: str | None = "20261130050000"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "agency_calendar_topics",
        sa.Column("project_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.add_column(
        "agency_calendar_topics",
        sa.Column("is_public", sa.Boolean(), server_default=sa.true(), nullable=False),
    )
    op.create_foreign_key(
        "fk_agency_calendar_topics_project_id",
        "agency_calendar_topics",
        "projects",
        ["project_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_agency_calendar_topics_project_id", "agency_calendar_topics", type_="foreignkey"
    )
    op.drop_column("agency_calendar_topics", "is_public")
    op.drop_column("agency_calendar_topics", "project_id")
