"""Add multiple agency calendar times and display controls.

Revision ID: 20261130030000
Revises: 20261130020000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "20261130030000"
down_revision: str | None = "20261130020000"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "agency_entries",
        sa.Column(
            "time_slots",
            sa.JSON().with_variant(postgresql.JSONB(), "postgresql"),
            server_default=sa.text("'[]'"),
            nullable=False,
        ),
    )
    op.add_column(
        "agency_entries",
        sa.Column("show_in_ticker", sa.Boolean(), server_default=sa.true(), nullable=False),
    )
    op.add_column(
        "agency_entries",
        sa.Column("emphasis_audience", sa.String(length=20), server_default="none", nullable=False),
    )


def downgrade() -> None:
    op.drop_column("agency_entries", "emphasis_audience")
    op.drop_column("agency_entries", "show_in_ticker")
    op.drop_column("agency_entries", "time_slots")
