"""Add timed and multi-day agency calendar entries.

Revision ID: 20261130010000
Revises: ea9771a9f3fa
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "20261130010000"
down_revision = "ea9771a9f3fa"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_google_calendar_configs",
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("access_token_enc", sa.Text(), nullable=True),
        sa.Column("refresh_token_enc", sa.Text(), nullable=True),
        sa.Column("token_expiry", sa.DateTime(timezone=True), nullable=True),
        sa.Column("authorized_email", sa.String(254), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_table(
        "agency_calendar_topics",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "agency_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("agency_profiles.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("links", postgresql.JSONB(), server_default="[]", nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index("ix_agency_calendar_topics_agency_id", "agency_calendar_topics", ["agency_id"])
    op.add_column("agency_entries", sa.Column("end_on", sa.Date(), nullable=True))
    op.add_column(
        "agency_entries", sa.Column("starts_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column("agency_entries", sa.Column("ends_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("agency_entries", sa.Column("location", sa.String(500), nullable=True))
    op.add_column(
        "agency_entries", sa.Column("topic_id", postgresql.UUID(as_uuid=True), nullable=True)
    )
    op.create_foreign_key(
        "fk_agency_entries_topic_id",
        "agency_entries",
        "agency_calendar_topics",
        ["topic_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_agency_entries_topic_id", "agency_entries", ["topic_id"])
    op.add_column("agency_entries", sa.Column("repeat_rule", sa.String(30), nullable=True))
    op.add_column("agency_entries", sa.Column("repeat_until", sa.Date(), nullable=True))
    op.add_column(
        "agency_entries",
        sa.Column("excluded_dates", postgresql.JSONB(), server_default="[]", nullable=False),
    )
    op.add_column(
        "agency_entries", sa.Column("parent_entry_id", postgresql.UUID(as_uuid=True), nullable=True)
    )
    op.create_foreign_key(
        "fk_agency_entries_parent_entry_id",
        "agency_entries",
        "agency_entries",
        ["parent_entry_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.create_index("ix_agency_entries_parent_entry_id", "agency_entries", ["parent_entry_id"])


def downgrade() -> None:
    op.drop_index("ix_agency_entries_parent_entry_id", table_name="agency_entries")
    op.drop_constraint("fk_agency_entries_parent_entry_id", "agency_entries", type_="foreignkey")
    op.drop_column("agency_entries", "parent_entry_id")
    op.drop_column("agency_entries", "excluded_dates")
    op.drop_column("agency_entries", "repeat_until")
    op.drop_column("agency_entries", "repeat_rule")
    op.drop_index("ix_agency_entries_topic_id", table_name="agency_entries")
    op.drop_constraint("fk_agency_entries_topic_id", "agency_entries", type_="foreignkey")
    op.drop_column("agency_entries", "topic_id")
    op.drop_column("agency_entries", "location")
    op.drop_column("agency_entries", "ends_at")
    op.drop_column("agency_entries", "starts_at")
    op.drop_column("agency_entries", "end_on")
    op.drop_table("agency_calendar_topics")
    op.drop_table("user_google_calendar_configs")
