"""Compare the immutable baseline with the archived chain on disposable PostgreSQL DBs."""

from __future__ import annotations

import io
import json
import os
import re
import tempfile
import unittest
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit

from alembic import command
from alembic.config import Config
from sqlalchemy import DateTime, Uuid, create_engine, inspect, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.schema import MetaData

API_ROOT = Path(__file__).resolve().parents[2] / "apps/api"


class MigrationBaselineTests(unittest.TestCase):
    def test_empty_baseline_matches_history_and_old_revision_can_upgrade(self) -> None:
        storage_temp = tempfile.TemporaryDirectory()
        self.addCleanup(storage_temp.cleanup)
        self.enterContext(
            patch.dict(
                os.environ,
                {
                    "STORAGE_BACKEND": "local",
                    "STORAGE_LOCAL_DIR": storage_temp.name,
                },
            )
        )
        url = os.environ.get("TEST_DATABASE_URL", "")
        parsed = urlsplit(url)
        if not url:
            self.skipTest("Requires explicit local TEST_DATABASE_URL")
        self.assertEqual(parsed.scheme, "postgresql+asyncpg")
        self.assertIn(parsed.hostname, {"localhost", "127.0.0.1", "::1"})
        self.assertTrue(parsed.path.endswith("_test"))
        self.assertFalse(parsed.query or parsed.fragment)
        sync_url = make_url(url).set(drivername="postgresql+psycopg2")
        admin = create_engine(sync_url, isolation_level="AUTOCOMMIT")
        names = [f"{kind}_{uuid.uuid4().hex}_test" for kind in ("baseline", "history", "offline")]
        created = []
        engines = []
        try:
            with admin.connect() as connection:
                for name in names:
                    connection.exec_driver_sql(f'CREATE DATABASE "{name}"')
                    created.append(name)
            for name in names:
                engines.append(create_engine(sync_url.set(database=name)))

            def migrate(engine, revision="head", *, baseline=False):
                config = Config(str(API_ROOT / "alembic.ini"))
                config.set_main_option("script_location", str(API_ROOT / "alembic"))
                config.attributes["bootstrap_baseline"] = baseline
                # 歷史 migration 含 CREATE INDEX CONCURRENTLY 的 autocommit_block，
                # 交易必須由 Alembic 管理，不能再包外部 engine.begin()。
                with engine.connect() as connection:
                    config.attributes["connection"] = connection
                    command.upgrade(config, revision)

            migrate(engines[0], baseline=True)
            check_config = Config(str(API_ROOT / "alembic.ini"))
            check_config.set_main_option("script_location", str(API_ROOT / "alembic"))
            with engines[0].connect() as connection:
                check_config.attributes["connection"] = connection
                command.check(check_config)
            migrate(engines[1], "20261115160000")
            with engines[1].begin() as connection:
                connection.exec_driver_sql(
                    "CREATE TABLE baseline_probe (value integer PRIMARY KEY)"
                )
                connection.exec_driver_sql("INSERT INTO baseline_probe VALUES (42)")
            matter_id, case_id, program_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
            with engines[1].begin() as connection:
                connection.execute(
                    text(
                        "INSERT INTO matters (id, title, matter_type, priority, visibility, status, "
                        "progress_percent, meta, is_active, created_at, updated_at) VALUES "
                        "(:id, '退役事情', 'administration', 'normal', 'internal', 'active', "
                        "0, '{}', true, now(), now())"
                    ),
                    {"id": matter_id},
                )
                connection.execute(
                    text(
                        "INSERT INTO governance_cases (id, matter_id, title, case_type, status, "
                        "meta, is_active, created_at, updated_at) VALUES "
                        "(:id, :matter_id, '退役案件', 'general', 'todo', '{}', true, now(), now())"
                    ),
                    {"id": case_id, "matter_id": matter_id},
                )
                connection.execute(
                    text(
                        "INSERT INTO programs (id, matter_id, name, status, sort_order, is_active, created_at, updated_at) "
                        "VALUES (:id, :matter_id, '退役專案', 'todo', 0, true, now(), now())"
                    ),
                    {"id": program_id, "matter_id": matter_id},
                )
                connection.execute(
                    text("UPDATE governance_cases SET program_id=:program_id WHERE id=:case_id"),
                    {"program_id": program_id, "case_id": case_id},
                )
            migrate(engines[1], "20261201030000")

            org_id, position_id, user_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
            ledger_id, period_id = uuid.uuid4(), uuid.uuid4()
            claim_id, reimbursement_id, reversal_id, manual_id = (
                uuid.uuid4(),
                uuid.uuid4(),
                uuid.uuid4(),
                uuid.uuid4(),
            )
            item_id, evidence_id = uuid.uuid4(), uuid.uuid4()
            from api.models.audit_log import AuditLog
            from api.services import audit_chain

            claim_audit = AuditLog(
                id=uuid.uuid4(),
                entity_type="finance_journal",
                entity_id=str(claim_id),
                action="finance.expense_update",
                meta={"previous_items": [{"name": "fixture item"}]},
                created_at=datetime.now(UTC),
                summary="fixture audit snapshot",
            )
            claim_audit.prev_hash = audit_chain.GENESIS_HASH
            claim_audit.self_hash = audit_chain.compute_self_hash(
                claim_audit, claim_audit.prev_hash
            )
            manual_audit = AuditLog(
                id=uuid.uuid4(),
                entity_type="finance_journal",
                entity_id=str(manual_id),
                action="finance.entry_update",
                meta={},
                created_at=claim_audit.created_at + timedelta(milliseconds=1),
                summary="保留中的一般分錄",
            )
            manual_audit.prev_hash = claim_audit.self_hash
            manual_audit.self_hash = audit_chain.compute_self_hash(
                manual_audit, manual_audit.prev_hash
            )
            retired_permission_codes = [
                "finance:expense_claim",
                "finance:procurement",
                "finance:school_payment",
                "finance:dues_payment",
            ]
            claim_key = f"finance/evidence/{ledger_id}/{uuid.uuid4().hex}.pdf"
            shared_key = f"finance/evidence/{ledger_id}/{uuid.uuid4().hex}.jpg"
            for key in (claim_key, shared_key):
                path = Path(storage_temp.name, *key.split("/"))
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"migration fixture")

            with engines[1].begin() as connection:
                connection.execute(
                    text(
                        "INSERT INTO orgs (id, name, is_active, default_permission_codes) "
                        "VALUES (:id, '財務 migration fixture', true, CAST(:codes AS jsonb))"
                    ),
                    {
                        "id": org_id,
                        "codes": json.dumps(["finance:view", *retired_permission_codes]),
                    },
                )
                connection.execute(
                    text(
                        "INSERT INTO positions (id, org_id, name, category, weight) "
                        "VALUES (:id, :org_id, 'migration fixture', 'council', 0)"
                    ),
                    {"id": position_id, "org_id": org_id},
                )
                connection.execute(
                    text(
                        "INSERT INTO users "
                        "(id, email, display_name, show_email, is_active, is_verified, "
                        "is_superuser, mfa_enabled, mfa_backup_code_hashes, "
                        "mfa_pending_backup_code_hashes, notification_preferences, ui_theme, ui_locale) "
                        "VALUES (:id, :email, 'fixture', true, true, false, false, false, "
                        "'{}'::jsonb, '{}'::jsonb, '{}'::jsonb, 'auto', 'zh-TW')"
                    ),
                    {"id": user_id, "email": f"finance-{user_id}@example.test"},
                )
                connection.execute(
                    text(
                        "INSERT INTO permissions (id, position_id, code) "
                        "VALUES (:id, :position_id, :code)"
                    ),
                    [
                        {"id": uuid.uuid4(), "position_id": position_id, "code": code}
                        for code in retired_permission_codes
                    ],
                )
                connection.execute(
                    text(
                        "INSERT INTO finance_ledgers (id, org_id, name, currency, is_active) "
                        "VALUES (:id, :org_id, 'fixture', 'TWD', true)"
                    ),
                    {"id": ledger_id, "org_id": org_id},
                )
                connection.execute(
                    text(
                        "INSERT INTO finance_fiscal_periods "
                        "(id, ledger_id, name, starts_on, ends_on, is_closed) "
                        "VALUES (:id, :ledger_id, 'fixture', '2026-01-01', '2026-12-31', false)"
                    ),
                    {"id": period_id, "ledger_id": ledger_id},
                )
                entry_rows = [
                    {
                        "id": claim_id,
                        "source_type": "expense_claim",
                        "source_id": None,
                        "source_event": "expense_claim",
                        "claim_status": "pending_review",
                        "evidence_url": shared_key,
                        "reversal_of_id": None,
                    },
                    {
                        "id": reimbursement_id,
                        "source_type": "expense_reimbursement",
                        "source_id": claim_id,
                        "source_event": "reimbursement",
                        "claim_status": None,
                        "evidence_url": None,
                        "reversal_of_id": None,
                    },
                    {
                        "id": manual_id,
                        "source_type": "manual_entry",
                        "source_id": None,
                        "source_event": "retained_manual_entry",
                        "claim_status": None,
                        "evidence_url": shared_key,
                        "reversal_of_id": None,
                    },
                ]
                connection.execute(
                    text(
                        "INSERT INTO finance_journal_entries "
                        "(id, ledger_id, period_id, entry_date, description, status, created_by_id, "
                        "source_type, source_id, source_event, claim_status, evidence_url, "
                        "reversal_of_id) VALUES "
                        "(:id, :ledger_id, :period_id, '2026-01-02', 'fixture', 'draft', :user_id, "
                        ":source_type, :source_id, :source_event, :claim_status, :evidence_url, "
                        ":reversal_of_id)"
                    ),
                    [
                        {"ledger_id": ledger_id, "period_id": period_id, "user_id": user_id, **row}
                        for row in entry_rows
                    ],
                )
                connection.execute(
                    text(
                        "INSERT INTO finance_journal_entries "
                        "(id, ledger_id, period_id, entry_date, description, status, created_by_id, "
                        "source_type, source_id, source_event, claim_status, reversal_of_id) "
                        "VALUES (:id, :ledger_id, :period_id, '2026-01-03', 'fixture reversal', "
                        "'reversed', :user_id, 'manual_entry', NULL, 'claim_reversal', NULL, :claim_id)"
                    ),
                    {
                        "id": reversal_id,
                        "ledger_id": ledger_id,
                        "period_id": period_id,
                        "user_id": user_id,
                        "claim_id": claim_id,
                    },
                )
                connection.execute(
                    text(
                        "INSERT INTO finance_expense_claim_items "
                        "(id, journal_entry_id, name, unit_price, quantity, unit) "
                        "VALUES (:id, :entry_id, 'fixture item', 10, 1, '項')"
                    ),
                    {"id": item_id, "entry_id": claim_id},
                )
                connection.execute(
                    text(
                        "INSERT INTO finance_expense_claim_item_evidence "
                        "(id, item_id, storage_key, filename, content_type, file_size, "
                        "evidence_type, uploaded_by_id) "
                        "VALUES (:id, :item_id, :key, 'fixture.pdf', 'application/pdf', 17, 'receipt', :user_id)"
                    ),
                    {
                        "id": evidence_id,
                        "item_id": item_id,
                        "key": claim_key,
                        "user_id": user_id,
                    },
                )
                connection.execute(
                    text(
                        "INSERT INTO audit_logs "
                        "(id, entity_type, entity_id, action, meta, created_at, summary, "
                        "prev_hash, self_hash) VALUES (:id, :entity_type, :entity_id, :action, "
                        "CAST(:meta AS jsonb), :created_at, :summary, :prev_hash, :self_hash)"
                    ),
                    {
                        "id": claim_audit.id,
                        "entity_type": claim_audit.entity_type,
                        "entity_id": claim_audit.entity_id,
                        "action": claim_audit.action,
                        "meta": json.dumps(claim_audit.meta),
                        "created_at": claim_audit.created_at,
                        "summary": claim_audit.summary,
                        "prev_hash": claim_audit.prev_hash,
                        "self_hash": claim_audit.self_hash,
                    },
                )
                connection.execute(
                    text(
                        "INSERT INTO audit_logs "
                        "(id, entity_type, entity_id, action, meta, created_at, summary, "
                        "prev_hash, self_hash) VALUES (:id, :entity_type, :entity_id, :action, "
                        "'{}'::jsonb, :created_at, :summary, :prev_hash, :self_hash)"
                    ),
                    {
                        "id": manual_audit.id,
                        "entity_type": manual_audit.entity_type,
                        "entity_id": manual_audit.entity_id,
                        "action": manual_audit.action,
                        "created_at": manual_audit.created_at,
                        "summary": manual_audit.summary,
                        "prev_hash": manual_audit.prev_hash,
                        "self_hash": manual_audit.self_hash,
                    },
                )
            from api.services.storage import LocalStorageBackend

            # Alembic may run inside a process whose cached settings point at another
            # storage root. Bind this integration fixture to its disposable directory.
            with patch(
                "api.services.storage.get_storage",
                return_value=LocalStorageBackend(storage_temp.name),
            ):
                migrate(engines[1])
            with engines[1].begin() as connection:
                tables = set(inspect(connection).get_table_names())
                self.assertFalse({"matters", "governance_cases", "programs"} & tables)
                self.assertFalse(
                    {
                        "finance_expense_claim_items",
                        "finance_expense_claim_item_evidence",
                    }
                    & tables
                )
                self.assertNotIn(
                    "claim_status",
                    {
                        column["name"]
                        for column in inspect(connection).get_columns("finance_journal_entries")
                    },
                )
                self.assertEqual(
                    connection.scalar(
                        text("SELECT count(*) FROM finance_journal_entries WHERE id = ANY(:ids)"),
                        {"ids": [claim_id, reimbursement_id, reversal_id]},
                    ),
                    0,
                )
                self.assertEqual(
                    connection.scalar(
                        text("SELECT count(*) FROM finance_journal_entries WHERE id = :id"),
                        {"id": manual_id},
                    ),
                    1,
                )
                self.assertEqual(
                    connection.scalar(
                        text("SELECT count(*) FROM audit_logs WHERE entity_id = :id"),
                        {"id": str(claim_id)},
                    ),
                    0,
                )
                redaction_row = (
                    connection.execute(
                        text(
                            "SELECT id, created_at, prev_hash, self_hash, certificate "
                            "FROM audit_log_redactions WHERE id = :id"
                        ),
                        {"id": claim_audit.id},
                    )
                    .mappings()
                    .one()
                )
                from api.models.audit_log_redaction import AuditLogRedaction

                redaction = AuditLogRedaction(**dict(redaction_row))
                self.assertEqual(
                    audit_chain.compute_expected_redaction_certificate(
                        redaction, redaction.certificate
                    ),
                    redaction.certificate,
                )
                self.assertEqual(
                    connection.scalar(
                        text("SELECT count(*) FROM audit_logs WHERE entity_id = :id"),
                        {"id": str(manual_id)},
                    ),
                    1,
                )
                self.assertEqual(
                    connection.scalar(
                        text("SELECT prev_hash FROM audit_logs WHERE entity_id = :id"),
                        {"id": str(manual_id)},
                    ),
                    redaction.self_hash,
                )
                self.assertEqual(
                    connection.scalar(
                        text("SELECT default_permission_codes FROM orgs WHERE id = :id"),
                        {"id": org_id},
                    ),
                    ["finance:view"],
                )
                self.assertEqual(
                    connection.scalar(
                        text("SELECT count(*) FROM permissions WHERE code = ANY(:codes)"),
                        {"codes": retired_permission_codes},
                    ),
                    0,
                )
            self.assertFalse(Path(storage_temp.name, *claim_key.split("/")).exists())
            self.assertTrue(Path(storage_temp.name, *shared_key.split("/")).exists())
            with engines[1].begin() as connection:
                connection.execute(
                    text("DELETE FROM audit_logs WHERE entity_id = :id"),
                    {"id": str(manual_id)},
                )
                connection.execute(
                    text("DELETE FROM audit_log_redactions WHERE id = :id"),
                    {"id": claim_audit.id},
                )
                connection.execute(
                    text("DELETE FROM finance_journal_entries WHERE id = :id"),
                    {"id": manual_id},
                )
                connection.execute(
                    text("DELETE FROM finance_fiscal_periods WHERE id = :id"),
                    {"id": period_id},
                )
                connection.execute(
                    text("DELETE FROM finance_ledgers WHERE id = :id"), {"id": ledger_id}
                )
                connection.execute(
                    text("DELETE FROM positions WHERE id = :id"), {"id": position_id}
                )
                connection.execute(text("DELETE FROM orgs WHERE id = :id"), {"id": org_id})
                connection.execute(text("DELETE FROM users WHERE id = :id"), {"id": user_id})
            with engines[1].begin() as connection:
                self.assertEqual(connection.scalar(text("SELECT value FROM baseline_probe")), 42)
                connection.exec_driver_sql("DROP TABLE baseline_probe")

            output = io.StringIO()
            offline_config = Config(str(API_ROOT / "alembic.ini"), output_buffer=output)
            offline_config.set_main_option("script_location", str(API_ROOT / "alembic"))
            offline_config.attributes["bootstrap_baseline"] = True
            command.upgrade(offline_config, "head", sql=True)
            with engines[2].connect() as connection:
                connection.execution_options(no_parameters=True).exec_driver_sql(output.getvalue())

            def snapshot(engine):
                with engine.connect() as connection:
                    inspector = inspect(connection)
                    result = {}
                    for table in sorted(inspector.get_table_names()):
                        columns = inspector.get_columns(table)
                        result[table] = {
                            "columns": [
                                (
                                    c["name"],
                                    str(c["type"]),
                                    getattr(c["type"], "enums", None),
                                    c["nullable"],
                                    c["default"],
                                )
                                for c in columns
                            ],
                            "pk": inspector.get_pk_constraint(table),
                            "fk": sorted(
                                inspector.get_foreign_keys(table), key=lambda c: c["name"]
                            ),
                            "indexes": sorted(
                                inspector.get_indexes(table), key=lambda c: c["name"]
                            ),
                            "checks": sorted(
                                [
                                    {
                                        **check,
                                        "sqltext": re.sub(
                                            r"::(?:character varying|text)\b(?:\[\])?",
                                            "",
                                            check["sqltext"],
                                        ),
                                    }
                                    for check in inspector.get_check_constraints(table)
                                ],
                                key=lambda c: c["name"],
                            ),
                            "unique": sorted(
                                inspector.get_unique_constraints(table), key=lambda c: c["name"]
                            ),
                        }
                        metadata = MetaData()
                        metadata.reflect(connection, only=[table])
                        definition = metadata.tables[table]
                        stable = [
                            column
                            for column in definition.columns
                            if not isinstance(column.type, (Uuid, DateTime))
                        ]
                        rows = connection.execute(select(*stable)).all() if stable else []
                        result[table]["seed_rows"] = sorted(repr(tuple(row)) for row in rows)
                    result["sequences"] = sorted(inspector.get_sequence_names())
                    result["triggers"] = (
                        connection.execute(
                            text(
                                "SELECT pg_get_triggerdef(oid) FROM pg_trigger "
                                "WHERE NOT tgisinternal ORDER BY pg_get_triggerdef(oid)"
                            )
                        )
                        .scalars()
                        .all()
                    )
                    return result

            retired_tables = {
                "activity_roles",
                "activity_members",
                "discord_activity_workspaces",
                "activity_links",
                "inventory_categories",
                "inventory_items",
                "inventory_transactions",
                "inventory_procurements",
                "inventory_procurement_items",
                "support_tickets",
                "support_ticket_events",
                "support_audit_logs",
                "support_approvals",
                "support_impersonation_sessions",
                "support_assistance_sessions",
                "support_guide_entries",
                "finance_bank_transactions",
                "programs",
                "planning_documents",
                "planning_document_revisions",
                "planning_document_attachments",
                "planning_document_revision_attachments",
                "matter_role_assignments",
                "governance_workflow_templates",
            }
            for engine in engines:
                self.assertFalse(retired_tables.intersection(inspect(engine).get_table_names()))

            baseline, history = snapshot(engines[0]), snapshot(engines[1])
            differences = []
            for table in sorted(set(baseline) | set(history)):
                if table not in baseline or table not in history:
                    differences.append(f"Missing object: {table}")
                elif baseline[table] != history[table]:
                    if isinstance(baseline[table], dict):
                        for key in baseline[table]:
                            if baseline[table][key] != history[table][key]:
                                differences.append(
                                    f"{table}.{key}: {baseline[table][key]!r} != {history[table][key]!r}"
                                )
                    else:
                        differences.append(f"{table}: {baseline[table]!r} != {history[table]!r}")
            self.assertFalse(differences, "\n".join(differences)[:8000])
            self.assertTrue(
                baseline == snapshot(engines[2]), "Offline SQL differs from online baseline"
            )
            downgrade_config = Config(str(API_ROOT / "alembic.ini"))
            downgrade_config.set_main_option("script_location", str(API_ROOT / "alembic"))
            with engines[0].connect() as connection:
                revision_before = connection.scalar(text("SELECT version_num FROM alembic_version"))
            with (
                engines[0].connect() as connection,
                self.assertRaisesRegex(RuntimeError, "pre-migration backup"),
            ):
                downgrade_config.attributes["connection"] = connection
                command.downgrade(downgrade_config, "20261117020000")
            with engines[0].connect() as connection:
                self.assertEqual(
                    connection.scalar(text("SELECT version_num FROM alembic_version")),
                    revision_before,
                )
            self.assertNotIn("programs", inspect(engines[0]).get_table_names())
            self.assertFalse(
                any(
                    name.startswith(("meal_", "menu_"))
                    for name in inspect(engines[0]).get_table_names()
                )
            )
        finally:
            for engine in engines:
                engine.dispose()
            with admin.connect() as connection:
                for name in created:
                    connection.exec_driver_sql(f'DROP DATABASE "{name}" WITH (FORCE)')
            admin.dispose()


if __name__ == "__main__":
    unittest.main()
