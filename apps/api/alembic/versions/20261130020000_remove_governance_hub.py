"""Remove the retired governance hub (matters, automation rules, timeline).

Revision ID: 20261130020000
Revises: 20261130010000
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20261130020000"
down_revision: str | None = "20261130010000"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# 子表在前：皆以 FK 指向 matters／governance_cases／governance_discord_workspaces。
_TABLES = (
    "governance_discord_event_routes",
    "governance_discord_workspaces",
    "automation_rules",
    "decisions",
    "timeline_events",
    "entity_relations",
    "matter_resources",
    "governance_cases",
    "matters",
)


def upgrade() -> None:
    op.execute("DELETE FROM outbox_events WHERE event_type = 'discord.governance_workspace_sync'")
    for table_name in _TABLES:
        op.drop_table(table_name)


def downgrade() -> None:
    raise RuntimeError("Governance hub tables were removed; restore from a pre-migration backup.")
