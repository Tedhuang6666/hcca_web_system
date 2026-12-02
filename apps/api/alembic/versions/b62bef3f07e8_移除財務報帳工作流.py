"""永久刪除報帳資料、附件及專用 schema。

Revision ID: b62bef3f07e8
Revises: 20261201030000
Create Date: 2026-12-02 09:20:39.143200

"""

from __future__ import annotations

import asyncio
import re
import uuid
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import context, op

# revision identifiers, used by Alembic.
revision: str = "b62bef3f07e8"
down_revision: str | Sequence[str] | None = "20261201030000"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_RETIRED_PERMISSION_CODES = (
    "finance:expense_claim",
    "finance:procurement",
    "finance:school_payment",
    "finance:dues_payment",
)
_EVIDENCE_NAME = re.compile(r"^[0-9a-f]{32}\.(?:jpg|jpeg|png|webp|pdf)$")
_RETIRED_ENTRY_IDS = """
WITH RECURSIVE retired_entry_ids(id) AS (
    SELECT seed.id FROM (
        SELECT id
        FROM finance_journal_entries
        WHERE source_type IN ('expense_claim', 'expense_reimbursement')
           OR claim_status IS NOT NULL
           OR procurement_status IS NOT NULL
           OR procurement_updated_by_id IS NOT NULL
           OR procurement_updated_at IS NOT NULL
           OR payment_status IS NOT NULL
           OR payment_by_id IS NOT NULL
           OR payment_at IS NOT NULL
           OR budget_included IS NOT NULL
           OR budget_included_by_id IS NOT NULL
           OR budget_included_at IS NOT NULL
           OR proposing_org_id IS NOT NULL
           OR advanced_by_id IS NOT NULL
           OR reimbursement_entry_id IS NOT NULL
        UNION
        SELECT entry.id
        FROM finance_journal_entries AS entry
        JOIN finance_expense_claim_items AS item ON item.journal_entry_id = entry.id
    ) AS seed
    UNION
    SELECT entry.id
    FROM finance_journal_entries AS entry
    JOIN retired_entry_ids AS retired
      ON entry.reversal_of_id = retired.id
      OR entry.reimbursement_entry_id = retired.id
      OR (entry.source_type = 'expense_reimbursement' AND entry.source_id = retired.id)
)
"""


def _claim_evidence_keys() -> list[str]:
    """找出報帳附件中未被任何保留中的財務資料共用的 storage key。"""
    connection = op.get_bind()
    result = connection.execute(
        sa.text(
            _RETIRED_ENTRY_IDS
            + """
            SELECT DISTINCT evidence_key, ledger_id
            FROM (
                SELECT evidence.storage_key AS evidence_key, entry.ledger_id AS ledger_id
                FROM finance_expense_claim_item_evidence AS evidence
                JOIN finance_expense_claim_items AS item ON item.id = evidence.item_id
                JOIN finance_journal_entries AS entry ON entry.id = item.journal_entry_id
                WHERE entry.id IN (SELECT id FROM retired_entry_ids)
                UNION
                SELECT entry.evidence_url AS evidence_key, entry.ledger_id AS ledger_id
                FROM finance_journal_entries AS entry
                WHERE entry.id IN (SELECT id FROM retired_entry_ids)
                  AND entry.evidence_url IS NOT NULL
            ) AS retired_evidence
            WHERE NOT EXISTS (
                SELECT 1 FROM finance_budget_expense_evidence AS kept
                WHERE kept.storage_key = retired_evidence.evidence_key
            )
              AND NOT EXISTS (
                SELECT 1 FROM finance_budget_allocation_evidence AS kept
                WHERE kept.storage_key = retired_evidence.evidence_key
            )
              AND NOT EXISTS (
                SELECT 1 FROM finance_journal_entries AS kept
                WHERE kept.evidence_url = retired_evidence.evidence_key
                  AND kept.id NOT IN (SELECT id FROM retired_entry_ids)
            )
            """
        )
    )
    keys = []
    for row in result:
        key, ledger_id = row
        prefix = f"finance/evidence/{ledger_id}/"
        if not isinstance(key, str) or not key.startswith(prefix):
            raise RuntimeError("報帳附件儲存鍵不符合帳本範圍，已停止刪除以待人工核對。")
        if not _EVIDENCE_NAME.fullmatch(key.removeprefix(prefix)):
            raise RuntimeError("報帳附件儲存鍵格式異常，已停止刪除以待人工核對。")
        keys.append(key)
    return keys


async def _delete_storage_objects(keys: list[str]) -> None:
    from api.services.storage import get_storage

    storage = get_storage()
    for offset in range(0, len(keys), 100):
        await asyncio.gather(*(storage.delete(key) for key in keys[offset : offset + 100]))


def _purge_retired_entries() -> None:
    op.execute(
        sa.text(
            _RETIRED_ENTRY_IDS + "DELETE FROM finance_journal_entries WHERE id IN "
            "(SELECT id FROM retired_entry_ids)"
        )
    )


def _ensure_audit_redaction_table() -> None:
    """保留稽核鏈 checkpoint，不保留已刪除事件的內容或識別欄位。"""
    op.execute(
        sa.text(
            "CREATE TABLE IF NOT EXISTS audit_log_redactions ("
            "id UUID PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL, "
            "prev_hash VARCHAR(128) NOT NULL, self_hash VARCHAR(128) NOT NULL, "
            "certificate VARCHAR(128) NOT NULL)"
        )
    )
    op.execute(
        sa.text(
            "CREATE INDEX IF NOT EXISTS ix_audit_log_redactions_created_id "
            "ON audit_log_redactions (created_at, id)"
        )
    )


def _redact_retired_audit_logs() -> None:
    """驗證整條舊鏈後，將報帳稽核事件轉成無內容的簽章 checkpoint。"""
    from api.core.config import settings
    from api.models.audit_log import AuditLog
    from api.services.audit_chain import (
        GENESIS_HASH,
        compute_expected_self_hash,
        compute_redaction_certificate,
    )

    connection = op.get_bind()
    target_ids = {
        uuid.UUID(str(row[0]))
        for row in connection.execute(
            sa.text(
                _RETIRED_ENTRY_IDS
                + "SELECT id FROM audit_logs WHERE entity_type = 'finance_journal' "
                "AND entity_id IN (SELECT id::text FROM retired_entry_ids)"
            )
        )
    }
    if not target_ids:
        return

    anchor_id = settings.AUDIT_CHAIN_LEGACY_ANCHOR_ID
    anchor_hash = settings.AUDIT_CHAIN_LEGACY_ANCHOR_HASH
    anchor_seen = False
    previous_hash = GENESIS_HASH
    checkpoints = []
    rows = connection.execution_options(stream_results=True).execute(
        sa.text(
            "SELECT id, entity_type, entity_id, action, actor_id, actor_email, meta, "
            "ip_address, created_at, summary, prev_hash, self_hash "
            "FROM audit_logs ORDER BY created_at, id"
        )
    )
    for result in rows.mappings():
        row = AuditLog(**dict(result))
        if not row.prev_hash or not row.self_hash or row.prev_hash != previous_hash:
            raise RuntimeError("稽核鏈缺漏或連結不連續；已停止清除報帳稽核資料。")
        expected_hash = compute_expected_self_hash(row, row.prev_hash, row.self_hash)
        if expected_hash is None or expected_hash != row.self_hash:
            raise RuntimeError("稽核鏈簽章無法驗證；已停止清除報帳稽核資料。")

        is_legacy = bool(re.fullmatch(r"[0-9a-f]{64}", row.self_hash))
        is_anchor = bool(anchor_id and str(row.id).lower() == anchor_id.lower())
        if is_anchor:
            anchor_seen = True
            if not is_legacy or not anchor_hash or row.self_hash != anchor_hash:
                raise RuntimeError("稽核鏈舊錨點不符；已停止清除報帳稽核資料。")
        elif is_legacy and (not anchor_id or anchor_seen):
            raise RuntimeError("稽核鏈舊簽章缺少有效錨點；已停止清除報帳稽核資料。")
        elif anchor_id and not anchor_seen and not is_legacy:
            raise RuntimeError("稽核鏈 HMAC 早於舊錨點；已停止清除報帳稽核資料。")

        if row.id in target_ids:
            checkpoints.append(
                {
                    "id": row.id,
                    "created_at": row.created_at,
                    "prev_hash": row.prev_hash,
                    "self_hash": row.self_hash,
                    "certificate": compute_redaction_certificate(
                        row.id, row.created_at, row.prev_hash, row.self_hash
                    ),
                }
            )
        previous_hash = row.self_hash

    rows.close()
    connection.execution_options(stream_results=False)
    if anchor_id and not anchor_seen:
        raise RuntimeError("稽核鏈舊錨點不存在；已停止清除報帳稽核資料。")

    connection.execute(
        sa.text(
            "INSERT INTO audit_log_redactions "
            "(id, created_at, prev_hash, self_hash, certificate) "
            "VALUES (:id, :created_at, :prev_hash, :self_hash, :certificate)"
        ),
        checkpoints,
    )
    connection.execute(
        sa.text("DELETE FROM audit_logs WHERE id = ANY(:ids)"), {"ids": list(target_ids)}
    )


def _purge_retired_permissions() -> None:
    quoted_codes = ", ".join(f"'{code}'" for code in _RETIRED_PERMISSION_CODES)
    codes = f"ARRAY[{quoted_codes}]::text[]"
    op.execute(sa.text(f"DELETE FROM permissions WHERE code = ANY({codes})"))
    op.execute(
        sa.text(
            "UPDATE orgs AS org SET default_permission_codes = COALESCE("
            "(SELECT jsonb_agg(code ORDER BY ordinal) "
            "FROM jsonb_array_elements_text(org.default_permission_codes) "
            "WITH ORDINALITY AS saved(code, ordinal) "
            f"WHERE code <> ALL({codes})), '[]'::jsonb) "
            f"WHERE org.default_permission_codes ?| {codes}"
        )
    )


def upgrade() -> None:
    """Upgrade schema."""
    _ensure_audit_redaction_table()
    evidence_keys = []
    if context.is_offline_mode():
        if not context.config.attributes.get("bootstrap_baseline"):
            raise RuntimeError("報帳清理需線上驗證稽核鏈與附件儲存，禁止產生離線 SQL。")
    else:
        evidence_keys = _claim_evidence_keys()
        _redact_retired_audit_logs()
    _purge_retired_entries()
    _purge_retired_permissions()
    # ### commands auto generated by Alembic - please adjust! ###
    op.drop_index(
        op.f("ix_finance_expense_claim_item_evidence_item"),
        table_name="finance_expense_claim_item_evidence",
    )
    op.drop_table("finance_expense_claim_item_evidence")
    op.drop_index(
        op.f("ix_finance_claim_item_budget_node"), table_name="finance_expense_claim_items"
    )
    op.drop_index(
        op.f("ix_finance_expense_claim_items_journal_entry_id"),
        table_name="finance_expense_claim_items",
    )
    op.drop_table("finance_expense_claim_items")
    op.drop_index(op.f("ix_finance_journal_advanced_by"), table_name="finance_journal_entries")
    op.drop_index(
        op.f("ix_finance_journal_entries_claim_status"), table_name="finance_journal_entries"
    )
    op.drop_index(op.f("ix_finance_journal_proposing_org"), table_name="finance_journal_entries")
    op.drop_constraint(
        op.f("fk_finance_journal_reimbursement"), "finance_journal_entries", type_="foreignkey"
    )
    op.drop_constraint(
        op.f("fk_finance_journal_proposing_org"), "finance_journal_entries", type_="foreignkey"
    )
    op.drop_constraint(
        op.f("fk_finance_journal_advanced_user"), "finance_journal_entries", type_="foreignkey"
    )
    op.drop_constraint(
        op.f("fk_finance_journal_procurement_user"), "finance_journal_entries", type_="foreignkey"
    )
    op.drop_constraint(
        op.f("fk_finance_journal_budget_user"), "finance_journal_entries", type_="foreignkey"
    )
    op.drop_constraint(
        op.f("fk_finance_journal_payment_user"), "finance_journal_entries", type_="foreignkey"
    )
    op.drop_column("finance_journal_entries", "payment_at")
    op.drop_column("finance_journal_entries", "procurement_updated_at")
    op.drop_column("finance_journal_entries", "budget_included_by_id")
    op.drop_column("finance_journal_entries", "procurement_status")
    op.drop_column("finance_journal_entries", "payment_by_id")
    op.drop_column("finance_journal_entries", "advanced_by_id")
    op.drop_column("finance_journal_entries", "payment_status")
    op.drop_column("finance_journal_entries", "reimbursement_entry_id")
    op.drop_column("finance_journal_entries", "budget_included_at")
    op.drop_column("finance_journal_entries", "claim_status")
    op.drop_column("finance_journal_entries", "payment_method")
    op.drop_column("finance_journal_entries", "budget_included")
    op.drop_column("finance_journal_entries", "proposing_org_id")
    op.drop_column("finance_journal_entries", "procurement_updated_by_id")
    # ### end Alembic commands ###
    if evidence_keys:
        asyncio.run(_delete_storage_objects(evidence_keys))


def downgrade() -> None:
    """Downgrade is blocked because the removed records and files are unrecoverable."""
    raise RuntimeError(
        "報帳資料與附件已永久刪除，無法由 downgrade 還原；請 restore from a pre-migration backup。"
    )
