"""Allow project milestones to repeat at the same time each day.

Revision ID: 20261130050000
Revises: 20261130040000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261130050000"
down_revision: str | None = "20261130040000"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "project_milestones",
        sa.Column("repeat_daily", sa.Boolean(), server_default=sa.false(), nullable=False),
    )


def downgrade() -> None:
    op.drop_column("project_milestones", "repeat_daily")
