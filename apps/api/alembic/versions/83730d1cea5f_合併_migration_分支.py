"""合併 migration 分支

Revision ID: 83730d1cea5f
Revises: 20261201040000, aa018f87f344
Create Date: 2026-12-17 09:11:47.830825

"""
from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = "83730d1cea5f"
down_revision: str | Sequence[str] | None = ("20261201040000", "aa018f87f344")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    pass


def downgrade() -> None:
    """Downgrade schema."""
    pass
