"""Add manual pause state for scheduled public links."""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "20261201020000"
down_revision = "20261201010000"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "public_links",
        sa.Column(
            "schedule_paused_manually",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
    )
    op.execute(
        sa.text(
            "UPDATE public_links SET schedule_paused_manually = true "
            "WHERE is_active = false AND (starts_at IS NOT NULL OR ends_at IS NOT NULL)"
        )
    )


def downgrade() -> None:
    op.drop_column("public_links", "schedule_paused_manually")
