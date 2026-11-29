"""Add public Google Calendar iCal URL to agency profiles.

Revision ID: 20261128020000
Revises: 20261128010000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261128020000"
down_revision: str | None = "20261128010000"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "agency_profiles",
        sa.Column("google_calendar_ics_url", sa.String(length=500), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("agency_profiles", "google_calendar_ics_url")
