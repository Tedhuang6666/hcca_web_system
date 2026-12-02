"""抽獎通行碼加入隨機 salt。

Revision ID: c46f2231b8aa
Revises: b62bef3f07e8
Create Date: 2026-12-02

"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c46f2231b8aa"
down_revision: str | Sequence[str] | None = "b62bef3f07e8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("raffle_events", sa.Column("access_code_salt", sa.String(32), nullable=True))


def downgrade() -> None:
    op.drop_column("raffle_events", "access_code_salt")
