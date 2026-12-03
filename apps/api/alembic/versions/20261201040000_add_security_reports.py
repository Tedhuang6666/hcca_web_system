"""Add public website vulnerability and bug reports.

Revision ID: 20261201040000
Revises: 20261201030000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "20261201040000"
down_revision: str | None = "20261201030000"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.create_table(
        "security_reports",
        sa.Column("id", _UUID, primary_key=True),
        sa.Column("reference_code", sa.String(32), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("severity", sa.String(20), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("steps_to_reproduce", sa.Text(), nullable=True),
        sa.Column("page_url", sa.String(500), nullable=True),
        sa.Column("contact_name", sa.String(100), nullable=True),
        sa.Column("contact_email", sa.String(254), nullable=True),
        sa.Column(
            "reporter_user_id",
            _UUID,
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "handled_by",
            _UUID,
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("resolution_note", sa.Text(), nullable=True),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.UniqueConstraint("reference_code", name="uq_security_reports_reference_code"),
    )
    op.create_index(
        "ix_security_reports_status_created",
        "security_reports",
        ["status", "created_at"],
    )
    op.create_index(
        "ix_security_reports_kind_severity",
        "security_reports",
        ["kind", "severity"],
    )


def downgrade() -> None:
    op.drop_index("ix_security_reports_kind_severity", table_name="security_reports")
    op.drop_index("ix_security_reports_status_created", table_name="security_reports")
    op.drop_table("security_reports")
