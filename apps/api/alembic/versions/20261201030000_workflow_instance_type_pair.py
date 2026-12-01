"""Constrain workflow instances to matching supported source types."""

from __future__ import annotations

from alembic import op

revision = "20261201030000"
down_revision = "20261201020000"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE workflow_instances
        ADD CONSTRAINT ck_workflow_instances_supported_types
        CHECK (
            workflow_type = source_type
            AND workflow_type IN ('council_proposal', 'judicial_petition')
        ) NOT VALID
        """
    )


def downgrade() -> None:
    op.drop_constraint(
        "ck_workflow_instances_supported_types",
        "workflow_instances",
        type_="check",
    )
