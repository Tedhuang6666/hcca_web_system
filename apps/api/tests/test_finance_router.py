"""財務總帳路由：報帳明細、科目管理與權限。"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from io import BytesIO
from zipfile import ZIP_DEFLATED, ZipFile

import pytest
from openpyxl import Workbook, load_workbook
from openpyxl.styles import PatternFill
from sqlalchemy import func, select

from api.core.clock import local_today
from api.models.finance import (
    BudgetSubmissionStatus,
    ChartAccount,
    ExpenseClaimItem,
    ExpensePaymentStatus,
    ExpenseProcurementStatus,
    FinanceBudgetAllocation,
    FinanceBudgetSubmission,
    FinanceLedger,
    FiscalPeriod,
    FundAccount,
)
from api.models.org import Org, Permission, Position, UserPosition
from api.services.finance import _parse_budget_workbook, initialize_ledger


def _colored_budget_workbook() -> bytes:
    workbook = Workbook()
    total = workbook.active
    total.title = "預算總表"
    total.append(["項目", "細項", "數量", "單價", "總額(含稅)", "項目總額", "備註"])
    total.append(["行政", "影印紙", "2包", 100, 200, 200, ""])
    total["E2"].fill = PatternFill("solid", fgColor="F4CCCC")
    total.append(["活動", "報名費", "10人", 50, 500, 200, ""])
    total["B3"].fill = PatternFill("solid", fgColor="FCE5CD")
    total["E3"].fill = PatternFill("solid", fgColor="D9EAD3")
    additions = workbook.create_sheet("本次新增")
    additions.append(["項目", "細項", "數量", "單價", "總額(含稅)", "項目總額", "備註"])
    additions.append(["活動", "報名費", "10人", 50, 500, 500, ""])
    additions["E2"].fill = PatternFill("solid", fgColor="D9EAD3")
    workbook.active = 1  # Saving while viewing additions must not double-count or omit the total.
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def test_budget_import_prefers_total_sheet_and_keeps_new_income_marker() -> None:
    expenses, incomes, _ = _parse_budget_workbook(_colored_budget_workbook())
    assert [row["detail"] for row in expenses] == ["影印紙"]
    assert incomes[0]["name"] == "報名費"
    assert incomes[0]["is_new"] is True
    assert expenses[0]["is_new"] is False
    expenses, incomes, _ = _parse_budget_workbook(_colored_budget_workbook(), full_snapshot=False)
    assert expenses == []
    assert [row["name"] for row in incomes] == ["報名費"]


def test_budget_import_rejects_oversized_xlsx_part_before_parsing() -> None:
    output = BytesIO()
    with (
        ZipFile(BytesIO(_colored_budget_workbook())) as source,
        ZipFile(output, "w", compression=ZIP_DEFLATED) as destination,
    ):
        for item in source.infolist():
            data = (
                b"A" * 10_000_001
                if item.filename == "xl/theme/theme1.xml"
                else source.read(item.filename)
            )
            destination.writestr(item.filename, data)

    with pytest.raises(ValueError, match="解壓後過大"):
        _parse_budget_workbook(output.getvalue())


def test_budget_import_rejects_excessive_sheet_rows() -> None:
    workbook = Workbook()
    sheet = workbook.active
    sheet["A5001"] = "尾列"
    output = BytesIO()
    workbook.save(output)

    with pytest.raises(ValueError, match="列數或欄數過多"):
        _parse_budget_workbook(output.getvalue())


async def _grant(db_session, user, code: str) -> Org:
    org = Org(name=f"finance-org-{uuid.uuid4().hex[:6]}")
    db_session.add(org)
    await db_session.flush()
    position = Position(org_id=org.id, name="財務人員")
    db_session.add(position)
    await db_session.flush()
    db_session.add(Permission(position_id=position.id, code=code))
    db_session.add(
        UserPosition(
            user_id=user.id,
            position_id=position.id,
            start_date=local_today() - timedelta(days=1),
            end_date=None,
        )
    )
    await db_session.flush()
    return org


async def _grant_many(db_session, users, codes: list[str]) -> Org:
    org = Org(name=f"finance-workflow-org-{uuid.uuid4().hex[:6]}")
    db_session.add(org)
    await db_session.flush()
    position = Position(org_id=org.id, name="財務工作小組")
    db_session.add(position)
    await db_session.flush()
    db_session.add_all([Permission(position_id=position.id, code=code) for code in codes])
    db_session.add_all(
        [
            UserPosition(
                user_id=user.id,
                position_id=position.id,
                start_date=local_today() - timedelta(days=1),
                end_date=None,
            )
            for user in users
        ]
    )
    await db_session.flush()
    return org


async def _grant_on_org(db_session, user, org: Org, codes: list[str]) -> None:
    position = Position(org_id=org.id, name=f"財務角色-{uuid.uuid4().hex[:6]}")
    db_session.add(position)
    await db_session.flush()
    db_session.add_all([Permission(position_id=position.id, code=code) for code in codes])
    db_session.add(
        UserPosition(
            user_id=user.id,
            position_id=position.id,
            start_date=local_today() - timedelta(days=1),
            end_date=None,
        )
    )
    await db_session.flush()


async def _make_ledger(db_session, org: Org | None = None):
    if org is None:
        org = Org(name=f"ledger-org-{uuid.uuid4().hex[:6]}")
        db_session.add(org)
        await db_session.flush()
    ledger = await initialize_ledger(db_session, org.id, "測試帳本")
    period = FiscalPeriod(
        ledger_id=ledger.id,
        name="115 學年度上學期",
        starts_on=date(2026, 7, 1),
        ends_on=date(2026, 12, 31),
    )
    db_session.add(period)
    await db_session.flush()
    fund = await db_session.scalar(
        select(ChartAccount).where(
            ChartAccount.ledger_id == ledger.id,
            ChartAccount.code == "1101",
        )
    )
    expense = await db_session.scalar(
        select(ChartAccount).where(
            ChartAccount.ledger_id == ledger.id,
            ChartAccount.code == "5101",
        )
    )
    return ledger, period, fund, expense


async def _make_budgeted_expense_claim(db_session, owner, authed_client_factory, make_user):
    from api.models.finance import (
        ExpenseClaimItemEvidence,
        ExpenseClaimStatus,
        FinanceBudget,
        FinanceBudgetNode,
        JournalEntry,
        JournalStatus,
    )

    org = await _grant(db_session, owner, "finance:expense_claim")
    ledger, period, fund, expense = await _make_ledger(db_session, org)
    reviewer = await make_user(email=f"finance-reviewer-{uuid.uuid4().hex[:8]}@school.edu")
    budget = FinanceBudget(
        ledger_id=ledger.id,
        period_id=period.id,
        name="報帳覆核測試預算",
    )
    db_session.add(budget)
    await db_session.flush()
    submission = FinanceBudgetSubmission(
        budget_id=budget.id,
        kind="initial",
        title="已核准測試預算",
        status=BudgetSubmissionStatus.APPROVED,
        created_by_id=owner.id,
        reviewed_by_id=reviewer.id,
        reviewed_at=datetime.now(UTC),
    )
    node = FinanceBudgetNode(budget_id=budget.id, name="文具費")
    db_session.add_all([submission, node])
    await db_session.flush()
    db_session.add(
        FinanceBudgetAllocation(
            submission_id=submission.id,
            node_id=node.id,
            amount=10_000,
            proposed_by_id=owner.id,
            proposing_org_id=org.id,
        )
    )
    await db_session.flush()
    fund_account_id = await db_session.scalar(
        select(FundAccount.id).where(FundAccount.chart_account_id == fund.id)
    )
    body = {
        "period_id": str(period.id),
        "entry_date": "2026-07-18",
        "fund_account_id": str(fund_account_id),
        "expense_account_id": str(expense.id),
        "description": "文具採購",
        "items": [
            {
                "name": "原子筆",
                "unit_price": 100,
                "quantity": 1,
                "unit": "支",
                "budget_node_id": str(node.id),
            }
        ],
    }
    actor = authed_client_factory(owner)
    response = await actor.post(f"/finance/ledgers/{ledger.id}/expense-claims", json=body)
    assert response.status_code == 201, response.text
    entry = await db_session.get(JournalEntry, uuid.UUID(response.json()["id"]))
    assert entry is not None
    now = datetime.now(UTC)
    entry.status = JournalStatus.POSTED
    entry.claim_status = ExpenseClaimStatus.APPROVED
    entry.reviewed_by_id = reviewer.id
    entry.posted_at = now
    entry.budget_included = True
    entry.budget_included_by_id = reviewer.id
    entry.budget_included_at = now
    evidence_key = f"finance/evidence/{ledger.id}/{uuid.uuid4()}.pdf"
    item = await db_session.scalar(
        select(ExpenseClaimItem).where(ExpenseClaimItem.journal_entry_id == entry.id)
    )
    assert item is not None
    db_session.add(
        ExpenseClaimItemEvidence(
            item_id=item.id,
            storage_key=evidence_key,
            filename="原始收據.pdf",
            content_type="application/pdf",
            file_size=1234,
            evidence_type="receipt",
            uploaded_by_id=owner.id,
        )
    )
    await db_session.flush()
    return {
        "actor": actor,
        "ledger": ledger,
        "period": period,
        "fund": fund,
        "expense": expense,
        "node": node,
        "entry": entry,
        "body": body,
        "evidence_key": evidence_key,
    }


async def test_budgeted_expense_claim_edit_returns_to_review_and_audits_previous_items(
    db_session, member_user, authed_client_factory, make_user
) -> None:
    from api.models.audit_log import AuditLog
    from api.models.finance import ExpenseClaimItemEvidence, ExpenseClaimStatus, JournalStatus

    case = await _make_budgeted_expense_claim(
        db_session, member_user, authed_client_factory, make_user
    )
    body = case["body"]
    body["description"] = "修正文具採購"
    body["items"][0]["name"] = "修正原子筆"
    body["items"][0]["unit_price"] = 125

    response = await case["actor"].patch(
        f"/finance/journals/{case['entry'].id}/expense-claim", json=body
    )

    assert response.status_code == 200, response.text
    result = response.json()
    assert result["status"] == JournalStatus.PENDING_REVIEW
    assert result["claim_status"] == ExpenseClaimStatus.PENDING_REVIEW
    assert result["reviewed_by_id"] is None
    assert result["posted_at"] is None
    assert result["budget_included"] is False
    assert result["budget_included_by_id"] is None
    assert result["budget_included_at"] is None
    evidence_count = await db_session.scalar(
        select(func.count())
        .select_from(ExpenseClaimItemEvidence)
        .join(ExpenseClaimItem)
        .where(ExpenseClaimItem.journal_entry_id == case["entry"].id)
    )
    assert evidence_count == 0
    audit = await db_session.scalar(
        select(AuditLog).where(
            AuditLog.entity_type == "finance_journal",
            AuditLog.entity_id == str(case["entry"].id),
            AuditLog.action == "finance.expense_reimbursement_update",
        )
    )
    assert audit is not None
    assert audit.meta["old_amount"] == 100
    assert audit.meta["new_amount"] == 125
    assert audit.meta["old_status"] == JournalStatus.POSTED
    assert audit.meta["new_status"] == JournalStatus.PENDING_REVIEW
    assert audit.meta["previous_items"][0]["name"] == "原子筆"
    assert audit.meta["previous_items"][0]["evidence"][0]["storage_key"] == case["evidence_key"]
    assert "NT$100 → NT$125" in audit.summary


async def test_budgeted_expense_claim_with_active_procurement_cannot_be_edited(
    db_session, member_user, authed_client_factory, make_user
) -> None:
    from api.models.finance import ExpenseProcurementStatus, JournalLine, JournalStatus

    case = await _make_budgeted_expense_claim(
        db_session, member_user, authed_client_factory, make_user
    )
    case["entry"].procurement_status = ExpenseProcurementStatus.ORDERED
    await db_session.flush()
    body = case["body"]
    body["items"][0]["unit_price"] = 125

    response = await case["actor"].patch(
        f"/finance/journals/{case['entry'].id}/expense-claim", json=body
    )

    assert response.status_code == 409
    assert "先取消請購" in response.json()["detail"]
    await db_session.refresh(case["entry"])
    assert case["entry"].status == JournalStatus.POSTED
    assert case["entry"].budget_included is True
    line = await db_session.scalar(
        select(JournalLine).where(
            JournalLine.entry_id == case["entry"].id,
            JournalLine.debit > 0,
        )
    )
    assert line is not None and line.debit == 100


async def test_expense_claim_edit_rejects_total_above_journal_integer_limit(
    db_session, member_user, authed_client_factory, make_user
) -> None:
    from api.models.finance import JournalLine, JournalStatus

    case = await _make_budgeted_expense_claim(
        db_session, member_user, authed_client_factory, make_user
    )
    body = case["body"]
    body["items"][0]["unit_price"] = 2_000_000_000
    body["items"][0]["quantity"] = 2

    response = await case["actor"].patch(
        f"/finance/journals/{case['entry'].id}/expense-claim", json=body
    )

    assert response.status_code == 400
    assert "可記錄上限" in response.json()["detail"]
    create_response = await case["actor"].post(
        f"/finance/ledgers/{case['ledger'].id}/expense-claims", json=body
    )
    assert create_response.status_code == 400
    assert "可記錄上限" in create_response.json()["detail"]
    await db_session.refresh(case["entry"])
    assert case["entry"].status == JournalStatus.POSTED
    assert case["entry"].budget_included is True
    line = await db_session.scalar(
        select(JournalLine).where(
            JournalLine.entry_id == case["entry"].id,
            JournalLine.debit > 0,
        )
    )
    assert line is not None and line.debit == 100


async def test_list_ledgers_only_returns_ledgers_the_user_can_view(
    db_session, member_user, client, authed_client_factory
) -> None:
    org = await _grant(db_session, member_user, "finance:view")
    visible_ledger, _, _, _ = await _make_ledger(db_session, org)
    hidden_ledger, _, _, _ = await _make_ledger(db_session)

    assert (await client.get("/finance/ledgers")).status_code == 401
    response = await authed_client_factory(member_user).get("/finance/ledgers")

    assert response.status_code == 200
    assert [item["id"] for item in response.json()] == [str(visible_ledger.id)]
    assert str(hidden_ledger.id) not in {item["id"] for item in response.json()}


def test_budget_import_classifies_income_by_amount_cell_not_category_or_row() -> None:
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["項目", "細項", "數量", "單價", "總額(含稅)", "項目總額", "備註"])
    sheet.append(["新生報到", "校商收入", "1式", "*", 21630, 20730, ""])
    sheet["E2"].fill = PatternFill(fill_type="solid", fgColor="D9EAD3")
    sheet.append([None, "午餐費", "9人", 100, 900, None, ""])
    sheet.append(["聖誕傳情", "餅乾費用", "4000份", 30, 120000, 32000, ""])
    sheet["F4"].fill = PatternFill(fill_type="solid", fgColor="D9EAD3")
    sheet.append([None, "販售收入", "4000份", 40, 160000, None, ""])
    sheet["E5"].fill = PatternFill(fill_type="solid", fgColor="D9EAD3")
    sheet.append(["行政雜支", "臨時支出", "1式", "*", 500, None, ""])
    buffer = BytesIO()
    workbook.save(buffer)

    expenses, income, skipped = _parse_budget_workbook(buffer.getvalue())

    assert [row["detail"] for row in expenses] == ["午餐費", "餅乾費用", "臨時支出"]
    assert [row["name"] for row in income] == ["校商收入", "販售收入"]
    total_only = expenses[-1]
    assert total_only["amount"] == 500
    assert total_only["unit_price"] is None
    assert total_only["note"] is None
    assert skipped == []


async def test_expense_claim_with_multiple_items_creates_pending_journal(
    db_session, member_user, authed_client_factory
) -> None:
    org = await _grant(db_session, member_user, "finance:expense_claim")
    ledger, period, fund, expense = await _make_ledger(db_session, org)
    fund_account_id = await db_session.scalar(
        select(FundAccount.id).where(FundAccount.chart_account_id == fund.id)
    )
    ac = authed_client_factory(member_user)

    response = await ac.post(
        f"/finance/ledgers/{ledger.id}/expense-claims",
        json={
            "period_id": str(period.id),
            "entry_date": "2026-07-18",
            "fund_account_id": str(fund_account_id),
            "expense_account_id": str(expense.id),
            "description": "文具採購",
            "items": [
                {
                    "name": "原子筆",
                    "unit_price": 200,
                    "tax_rate": 5,
                    "quantity": 1,
                    "budget_exception_note": "尚未編列",
                },
                {
                    "name": "立可帶",
                    "unit_price": 35,
                    "quantity": 2,
                    "budget_exception_note": "尚未編列",
                },
                {
                    "name": "膠帶",
                    "unit_price": 20,
                    "quantity": 1,
                    "budget_exception_note": "尚未編列",
                },
            ],
        },
    )

    assert response.status_code == 201
    assert response.json()["status"] == "pending_review"
    assert response.json()["lines"][0]["debit"] == 300
    items = list(
        (
            await db_session.execute(
                select(ExpenseClaimItem).where(
                    ExpenseClaimItem.journal_entry_id == uuid.UUID(response.json()["id"])
                )
            )
        ).scalars()
    )
    assert [
        (item.name, item.unit_price, item.tax_rate, item.quantity, item.unit) for item in items
    ] == [
        ("原子筆", 200, 5, 1, "項"),
        ("立可帶", 35, 0, 2, "項"),
        ("膠帶", 20, 0, 1, "項"),
    ]


async def test_expense_claim_review_requires_independent_reviewer(
    db_session, member_user, make_user, authed_client_factory
) -> None:
    from api.models.finance import JournalEntry, JournalStatus

    advancee = await make_user(email=f"advancee-{uuid.uuid4().hex[:8]}@school.edu")
    reviewer = await make_user(email=f"reviewer-{uuid.uuid4().hex[:8]}@school.edu")
    org = await _grant_many(
        db_session,
        [member_user, advancee, reviewer],
        ["finance:expense_claim", "finance:review"],
    )
    ledger, period, fund, expense = await _make_ledger(db_session, org)
    fund_account_id = await db_session.scalar(
        select(FundAccount.id).where(FundAccount.chart_account_id == fund.id)
    )
    creator_client = authed_client_factory(member_user)
    advancee_client = authed_client_factory(advancee)
    reviewer_client = authed_client_factory(reviewer)

    async def create_claim(
        client, description: str, *, advanced_by_id: uuid.UUID | None = None
    ) -> str:
        payload = {
            "period_id": str(period.id),
            "entry_date": "2026-07-18",
            "fund_account_id": str(fund_account_id),
            "expense_account_id": str(expense.id),
            "description": description,
            "items": [
                {
                    "name": "文具",
                    "unit_price": 100,
                    "quantity": 1,
                    "budget_exception_note": "尚未編列預算",
                }
            ],
        }
        if advanced_by_id is not None:
            payload.update({"payment_method": "advance", "advanced_by_id": str(advanced_by_id)})
        response = await client.post(
            f"/finance/ledgers/{ledger.id}/expense-claims",
            json=payload,
        )
        assert response.status_code == 201
        return response.json()["id"]

    claim_id = await create_claim(
        creator_client, "建立者與代墊人不得覆核", advanced_by_id=advancee.id
    )
    for client in (creator_client, advancee_client):
        reviewed = await client.post(f"/finance/journals/{claim_id}/post")
        assert reviewed.status_code == 403
        returned = await client.post(
            f"/finance/journals/{claim_id}/return", json={"note": "請補上憑證說明"}
        )
        assert returned.status_code == 403

    claim = await db_session.get(JournalEntry, uuid.UUID(claim_id))
    assert claim is not None
    await db_session.refresh(claim)
    assert claim.status == JournalStatus.PENDING_REVIEW
    assert claim.reviewed_by_id is None

    reviewed = await reviewer_client.post(f"/finance/journals/{claim_id}/post")
    assert reviewed.status_code == 200
    assert reviewed.json()["claim_status"] == "approved"

    returned_claim = await create_claim(creator_client, "獨立覆核人退回報帳")
    returned = await reviewer_client.post(
        f"/finance/journals/{returned_claim}/return", json={"note": "請補上憑證說明"}
    )
    assert returned.status_code == 200
    assert returned.json()["claim_status"] == "returned"


async def test_advance_reimbursement_waits_for_independent_posting(
    db_session, member_user, make_user, authed_client_factory
) -> None:
    from api.models.finance import JournalEntry, JournalStatus

    advancee = await make_user(email=f"advancee-{uuid.uuid4().hex[:8]}@school.edu")
    payer = await make_user(email=f"payer-{uuid.uuid4().hex[:8]}@school.edu")
    reviewer = await make_user(email=f"reviewer-{uuid.uuid4().hex[:8]}@school.edu")
    org = await _grant_many(
        db_session,
        [member_user, advancee, payer, reviewer],
        ["finance:expense_claim", "finance:review", "finance:dues_payment"],
    )
    ledger, period, fund, expense = await _make_ledger(db_session, org)
    fund_account_id = await db_session.scalar(
        select(FundAccount.id).where(FundAccount.chart_account_id == fund.id)
    )
    creator_client = authed_client_factory(member_user)
    advancee_client = authed_client_factory(advancee)
    payer_client = authed_client_factory(payer)
    reviewer_client = authed_client_factory(reviewer)

    created = await creator_client.post(
        f"/finance/ledgers/{ledger.id}/expense-claims",
        json={
            "period_id": str(period.id),
            "entry_date": "2026-07-18",
            "fund_account_id": str(fund_account_id),
            "expense_account_id": str(expense.id),
            "description": "待獨立覆核的代墊報帳",
            "payment_method": "advance",
            "advanced_by_id": str(advancee.id),
            "items": [
                {
                    "name": "活動耗材",
                    "unit_price": 100,
                    "quantity": 1,
                    "budget_exception_note": "尚未編列預算",
                }
            ],
        },
    )
    assert created.status_code == 201
    claim_id = created.json()["id"]
    approved = await reviewer_client.post(f"/finance/journals/{claim_id}/post")
    assert approved.status_code == 200

    claim = await db_session.get(JournalEntry, uuid.UUID(claim_id))
    assert claim is not None
    claim.budget_included = True
    await db_session.flush()

    reimbursed = await payer_client.post(
        f"/finance/journals/{claim_id}/reimburse-advance",
        json={
            "period_id": str(period.id),
            "entry_date": "2026-07-18",
            "fund_account_id": str(fund_account_id),
            "payment_status": "dues_paid",
        },
    )
    assert reimbursed.status_code == 200
    await db_session.refresh(claim)
    assert claim.reimbursement_entry_id is not None
    reimbursement = await db_session.get(JournalEntry, claim.reimbursement_entry_id)
    assert reimbursement is not None
    assert reimbursement.status == JournalStatus.PENDING_REVIEW
    assert reimbursement.reviewed_by_id is None
    assert reimbursement.created_by_id == payer.id

    for client in (creator_client, advancee_client, payer_client):
        rejected = await client.post(f"/finance/journals/{reimbursement.id}/post")
        assert rejected.status_code == 403

    posted = await reviewer_client.post(f"/finance/journals/{reimbursement.id}/post")
    assert posted.status_code == 200
    await db_session.refresh(reimbursement)
    assert reimbursement.status == JournalStatus.POSTED
    assert reimbursement.reviewed_by_id == reviewer.id


async def test_create_expense_claim_without_permission_returns_403(
    db_session, member_user, authed_client_factory
) -> None:
    ledger, period, fund, expense = await _make_ledger(db_session)
    fund_account_id = await db_session.scalar(
        select(FundAccount.id).where(FundAccount.chart_account_id == fund.id)
    )
    ac = authed_client_factory(member_user)

    response = await ac.post(
        f"/finance/ledgers/{ledger.id}/expense-claims",
        json={
            "period_id": str(period.id),
            "entry_date": "2026-07-18",
            "fund_account_id": str(fund_account_id),
            "expense_account_id": str(expense.id),
            "description": "沒有權限的報帳",
            "items": [{"name": "原子筆", "unit_price": 12, "quantity": 1}],
        },
    )

    assert response.status_code == 403


async def test_update_expense_account_name_with_manage_permission(
    db_session, member_user, authed_client_factory
) -> None:
    org = await _grant(db_session, member_user, "finance:manage")
    ledger, _, _, expense = await _make_ledger(db_session, org)
    ac = authed_client_factory(member_user)

    response = await ac.patch(
        f"/finance/ledgers/{ledger.id}/accounts/{expense.id}",
        json={"name": "活動文具支出"},
    )

    assert response.status_code == 200
    assert response.json()["name"] == "活動文具支出"


async def test_opening_balance_can_be_corrected_without_exposing_uuid(
    db_session, member_user, authed_client_factory
) -> None:
    org = await _grant_many(
        db_session, [member_user], ["finance:record", "finance:review", "finance:view"]
    )
    ledger, period, fund, _ = await _make_ledger(db_session, org)
    equity = await db_session.scalar(
        select(ChartAccount).where(
            ChartAccount.ledger_id == ledger.id,
            ChartAccount.account_type == "equity",
        )
    )
    fund_account = await db_session.scalar(
        select(FundAccount).where(FundAccount.chart_account_id == fund.id)
    )
    ac = authed_client_factory(member_user)
    created = await ac.post(
        f"/finance/ledgers/{ledger.id}/journals",
        json={
            "period_id": str(period.id),
            "entry_date": "2026-07-01",
            "description": "期初餘額｜銀行存款",
            "source_type": "manual_entry",
            "source_event": "opening",
            "lines": [
                {"account_id": str(fund.id), "debit": 500},
                {"account_id": str(equity.id), "credit": 500},
            ],
        },
    )
    assert created.status_code == 201
    assert created.json()["reference_no"].startswith("FIN-260701-")
    assert created.json()["created_by_name"] == member_user.display_name

    entry_id = created.json()["id"]
    await ac.post(f"/finance/journals/{entry_id}/submit")
    corrected = await ac.patch(
        f"/finance/journals/{entry_id}/manual-entry",
        json={
            "period_id": str(period.id),
            "entry_date": "2026-07-01",
            "fund_account_id": str(fund_account.id),
            "counterpart_account_id": str(equity.id),
            "description": "期初餘額｜銀行存款",
            "amount": 650,
        },
    )
    assert corrected.status_code == 200
    assert corrected.json()["id"] == entry_id
    assert corrected.json()["effective_amount"] == 650
    assert sum(line["debit"] for line in corrected.json()["lines"]) == 650

    posted = await ac.post(f"/finance/journals/{entry_id}/post")
    assert posted.status_code == 200
    adjustment = await ac.patch(
        f"/finance/journals/{entry_id}/manual-entry",
        json={
            "period_id": str(period.id),
            "entry_date": "2026-07-02",
            "fund_account_id": str(fund_account.id),
            "counterpart_account_id": str(equity.id),
            "description": "銀行存款",
            "amount": 700,
        },
    )
    assert adjustment.status_code == 200
    assert adjustment.json()["id"] != entry_id
    assert adjustment.json()["source_event"].startswith("opening_adjustment:")
    assert adjustment.json()["status"] == "pending_review"
    assert sum(line["debit"] for line in adjustment.json()["lines"]) == 50

    posted_adjustment = await ac.post(f"/finance/journals/{adjustment.json()['id']}/post")
    assert posted_adjustment.status_code == 200
    second_adjustment = await ac.patch(
        f"/finance/journals/{entry_id}/manual-entry",
        json={
            "period_id": str(period.id),
            "entry_date": "2026-07-03",
            "fund_account_id": str(fund_account.id),
            "counterpart_account_id": str(equity.id),
            "description": "銀行存款",
            "amount": 675,
        },
    )
    assert second_adjustment.status_code == 200
    assert second_adjustment.json()["id"] != adjustment.json()["id"]
    assert sum(line["credit"] for line in second_adjustment.json()["lines"]) == 25


async def test_import_budget_xlsx_creates_categories_and_allocations(
    db_session, member_user, authed_client_factory
) -> None:
    org = await _grant_many(db_session, [member_user], ["finance:budget", "finance:view"])
    ledger, period, _, _ = await _make_ledger(db_session, org)
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["項目", "細項", "數量", "單價", "總額(含稅)", "備註"])
    sheet.append(["行政雜支", "文具購買", 2, 150, 300, ""])
    sheet.append([None, "臨時支出", 1, "*", 500, "核准後補憑證"])
    sheet.append(["收入", None, None, None, None, None])
    sheet["A4"].fill = PatternFill(fill_type="solid", fgColor="FF92D050")
    sheet.append([None, "活動報名費", 1, 300, 300, "春季活動"])
    sheet["E5"].fill = PatternFill(fill_type="solid", fgColor="D9EAD3")
    sheet.append([None, "活動餐點", 1, 250, 250, "同一分類中的支出"])
    sheet.append(["行政雜支", "影印紙", 2, 100, 200, ""])
    file_buffer = BytesIO()
    workbook.save(file_buffer)

    response = await authed_client_factory(member_user).post(
        f"/finance/ledgers/{ledger.id}/budgets/import",
        data={
            "period_id": str(period.id),
            "name": "115 學年度預算",
            "title": "預算案匯入",
            "council_approved_on": "2026-08-19",
        },
        files={
            "file": (
                "預算案.xlsx",
                file_buffer.getvalue(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )

    assert response.status_code == 201
    assert response.json()["budget"]["is_public"] is True
    assert response.json()["submission"]["status"] == "approved"
    assert response.json()["categories_created"] == 2
    assert response.json()["allocations_created"] == 4
    assert response.json()["income_items_created"] == 1
    assert response.json()["skipped_rows"] == []
    detail = await authed_client_factory(member_user).get(
        f"/finance/budgets/{response.json()['budget']['id']}"
    )
    assert detail.status_code == 200
    assert sorted(allocation["amount"] for allocation in detail.json()["allocations"]) == [
        200,
        250,
        300,
        500,
    ]
    imported_without_unit_price = next(
        node for node in detail.json()["nodes"] if node["name"] == "臨時支出"
    )
    imported_total_allocation = next(
        item
        for item in detail.json()["allocations"]
        if item["node_id"] == imported_without_unit_price["id"]
    )
    assert imported_total_allocation["amount"] == 500
    assert imported_total_allocation["note"] == "核准後補憑證"
    assert "原始單價未提供" not in imported_total_allocation["note"]
    assert [item["name"] for item in detail.json()["income_items"]] == ["活動報名費"]
    assert detail.json()["income_items"][0]["category"] == "收入"

    replacement = Workbook()
    replacement_sheet = replacement.active
    replacement_sheet.append(["項目", "細項", "數量", "單價", "總額(含稅)", "備註"])
    replacement_sheet.append(["行政雜支", "文具購買", 4, 180, 720, "改用新版估價"])
    replacement_buffer = BytesIO()
    replacement.save(replacement_buffer)
    reimported = await authed_client_factory(member_user).post(
        f"/finance/ledgers/{ledger.id}/budgets/import",
        data={
            "period_id": str(period.id),
            "name": "115 學年度預算",
            "budget_id": response.json()["budget"]["id"],
            "council_approved_on": "2026-08-20",
        },
        files={
            "file": (
                "預算案修正版.xlsx",
                replacement_buffer.getvalue(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert reimported.status_code == 201
    assert reimported.json()["budget"]["id"] == response.json()["budget"]["id"]
    assert reimported.json()["submission"]["id"] != response.json()["submission"]["id"]
    detail_after_reimport = await authed_client_factory(member_user).get(
        f"/finance/budgets/{response.json()['budget']['id']}"
    )
    assert sorted(
        allocation["amount"] for allocation in detail_after_reimport.json()["allocations"]
    ) == [200, 250, 300, 500, 720]
    assert [item["name"] for item in detail_after_reimport.json()["income_items"]] == ["活動報名費"]
    # Complete workbooks are snapshots: keep historical rows but count only the new baseline.
    assert sum(node["allocated_amount"] for node in detail_after_reimport.json()["nodes"]) == 720
    assert reimported.json()["submission"]["is_full_snapshot"] is True
    public = await authed_client_factory(member_user).get(
        f"/finance/public/budgets/{response.json()['budget']['id']}"
    )
    assert [item["amount"] for item in public.json()["allocations"]] == [720]
    settlement = await authed_client_factory(member_user).get(
        f"/finance/ledgers/{ledger.id}/periods/{period.id}/settlement"
    )
    assert settlement.status_code == 200
    assert settlement.json()["budgeted_total"] == 720
    assert "臨時支出" in {node["name"] for node in detail_after_reimport.json()["nodes"]}


async def test_budget_import_is_approved_without_review_permission(
    db_session, member_user, authed_client_factory
) -> None:
    org = await _grant_many(db_session, [member_user], ["finance:budget", "finance:view"])
    ledger, period, _, _ = await _make_ledger(db_session, org)
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["項目", "細項", "數量", "單價", "總額(含稅)", "備註"])
    sheet.append(["行政雜支", "文具", 1, 200, 200, ""])
    file_buffer = BytesIO()
    workbook.save(file_buffer)
    upload = {
        "file": (
            "預算案.xlsx",
            file_buffer.getvalue(),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
    }
    endpoint = f"/finance/ledgers/{ledger.id}/budgets/import"
    form = {
        "period_id": str(period.id),
        "name": "115 學年度預算",
        "council_approved_on": "2026-08-19",
    }

    missing_date = await authed_client_factory(member_user).post(
        endpoint, data={"period_id": str(period.id), "name": "115 學年度預算"}, files=upload
    )
    assert missing_date.status_code == 201
    assert missing_date.json()["submission"]["council_approved_on"] is None

    approved = await authed_client_factory(member_user).post(endpoint, data=form, files=upload)
    assert approved.status_code == 201
    assert approved.json()["submission"]["status"] == "approved"
    assert approved.json()["submission"]["council_approved_on"] == "2026-08-19"


async def test_budget_expense_without_items_is_visible_on_public_budget(
    db_session, member_user, make_user, client, authed_client_factory
) -> None:
    org = await _grant_many(db_session, [member_user], ["finance:budget", "finance:view"])
    viewer = await make_user(email="budget-expense-viewer@school.edu")
    await _grant_on_org(db_session, viewer, org, ["finance:view"])
    ledger, period, _, _ = await _make_ledger(db_session, org)
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["項目", "細項", "數量", "單價", "總額(含稅)", "備註"])
    sheet.append(["行政雜支", "文具費", "1式", "*", 2000, ""])
    file_buffer = BytesIO()
    workbook.save(file_buffer)
    anonymous_client = client
    client = authed_client_factory(member_user)

    imported = await client.post(
        f"/finance/ledgers/{ledger.id}/budgets/import",
        data={
            "period_id": str(period.id),
            "name": "測試預算",
            "council_approved_on": "2026-08-19",
        },
        files={
            "file": (
                "預算案.xlsx",
                file_buffer.getvalue(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert imported.status_code == 201
    budget_id = imported.json()["budget"]["id"]
    budget = await client.get(f"/finance/budgets/{budget_id}")
    allocation_id = budget.json()["allocations"][0]["id"]

    expense = await client.post(
        f"/finance/budgets/{budget_id}/expenses",
        json={
            "allocation_id": allocation_id,
            "entry_date": "2026-08-20",
            "purpose": "文具補貨",
            "total_amount": 950,
            "items": [],
        },
    )
    assert expense.status_code == 201
    assert expense.json()["total_amount"] == 950
    assert expense.json()["items"] == []
    assert expense.json()["department_org_id"] == str(org.id)
    assert expense.json()["department_name"] == org.name

    other_department = Org(name="活動部")
    db_session.add(other_department)
    await db_session.flush()
    update_path = f"/finance/budgets/{budget_id}/expenses/{expense.json()['id']}"
    update_body = {
        "allocation_id": allocation_id,
        "department_org_id": str(other_department.id),
        "entry_date": "2026-08-21",
        "purpose": "文具與紙張補貨",
        "note": "已補上第二張收據",
        "items": [
            {
                "name": "影印紙",
                "unit_price": 1500,
                "tax_rate": 5,
                "quantity": 2,
                "unit": "箱",
            }
        ],
    }
    assert (await anonymous_client.patch(update_path, json=update_body)).status_code == 401
    assert (
        await authed_client_factory(viewer).patch(update_path, json=update_body)
    ).status_code == 403

    updated = await authed_client_factory(member_user).patch(update_path, json=update_body)
    assert updated.status_code == 200
    assert updated.json()["entry_date"] == "2026-08-21"
    assert updated.json()["purpose"] == "文具與紙張補貨"
    assert updated.json()["total_amount"] == 3150
    assert updated.json()["note"] == "已補上第二張收據"
    assert updated.json()["department_org_id"] == str(other_department.id)
    assert updated.json()["department_name"] == other_department.name
    assert updated.json()["items"][0]["name"] == "影印紙"

    public = await client.get(f"/finance/public/budgets/{budget_id}")
    assert public.status_code == 200
    assert public.json()["expenses"][0]["purpose"] == "文具與紙張補貨"
    assert public.json()["expenses"][0]["total_amount"] == 3150
    assert public.json()["expenses"][0]["items"][0]["name"] == "影印紙"


async def test_finance_test_reset_is_superuser_only_and_clears_finance_data(
    db_session, member_user, authed_client_factory, monkeypatch
) -> None:
    ledger, _, _, _ = await _make_ledger(db_session)
    client = authed_client_factory(member_user)

    monkeypatch.setenv("ENVIRONMENT", "production")
    disabled = await client.delete("/finance/test-reset")
    assert disabled.status_code == 404
    assert (
        await db_session.scalar(select(FinanceLedger.id).where(FinanceLedger.id == ledger.id))
        == ledger.id
    )

    monkeypatch.setenv("ENVIRONMENT", "test")
    forbidden = await client.delete("/finance/test-reset")
    assert forbidden.status_code == 403
    assert (
        await db_session.scalar(select(FinanceLedger.id).where(FinanceLedger.id == ledger.id))
        == ledger.id
    )

    member_user.is_superuser = True
    await db_session.flush()
    cleared = await client.delete("/finance/test-reset")

    assert cleared.status_code == 200
    assert cleared.json()["records_deleted"] > 0
    assert cleared.json()["evidence_files_failed"] == 0
    assert (
        await db_session.scalar(select(FinanceLedger.id).where(FinanceLedger.id == ledger.id))
        is None
    )


async def test_council_review_draft_has_a_public_page_without_internal_data(
    db_session, member_user, authed_client_factory
) -> None:
    org = await _grant_many(db_session, [member_user], ["finance:budget", "finance:view"])
    ledger, period, _, _ = await _make_ledger(db_session, org)
    client = authed_client_factory(member_user)
    budget = await client.post(
        f"/finance/ledgers/{ledger.id}/budgets",
        json={"period_id": str(period.id), "name": "議員審理預算"},
    )
    submission = await client.post(
        f"/finance/budgets/{budget.json()['id']}/submissions",
        json={"kind": "initial", "title": "115 學年度送審草案"},
    )
    node = await client.post(
        f"/finance/budget-submissions/{submission.json()['id']}/nodes",
        json={"name": "活動支出"},
    )
    allocation = await client.post(
        f"/finance/budget-submissions/{submission.json()['id']}/allocations",
        json={
            "node_id": node.json()["id"],
            "amount": 3600,
            "proposing_org_id": str(org.id),
            "note": "供議員審理的活動預算",
        },
    )
    assert allocation.status_code == 201

    published = await client.patch(
        f"/finance/budget-submissions/{submission.json()['id']}/council-review-publication",
        json={"is_public": True},
    )
    assert published.status_code == 200
    assert published.json()["is_council_review_public"] is True
    assert (await client.get(f"/finance/public/budgets/{budget.json()['id']}")).status_code == 404

    public_list = await client.get("/finance/public/budgets")
    public_item = next(
        item
        for item in public_list.json()
        if item["id"] == budget.json()["id"] and item["visibility"] == "council_review"
    )
    assert public_item["review_submission_id"] == submission.json()["id"]
    public_detail = await client.get(
        f"/finance/public/budgets/{budget.json()['id']}",
        params={"review_submission_id": submission.json()["id"]},
    )
    assert public_detail.status_code == 200
    assert public_detail.json()["visibility"] == "council_review"
    assert public_detail.json()["review_submission"]["status"] == "draft"
    assert public_detail.json()["allocations"][0]["amount"] == 3600
    assert "proposed_by_id" not in public_detail.json()["allocations"][0]
    assert "evidence" not in public_detail.json()["allocations"][0]


async def test_public_finance_totals_and_expenses_only_show_published_budget_data(
    db_session, member_user, make_user, client, authed_client_factory
) -> None:
    reviewer = await make_user(email="finance-public-reviewer@school.edu")
    org = await _grant_many(
        db_session,
        [member_user, reviewer],
        [
            "finance:record",
            "finance:view",
            "finance:expense_claim",
            "finance:review",
            "finance:school_payment",
            "finance:budget",
            "finance:budget_review",
        ],
    )
    ledger, period, fund, expense = await _make_ledger(db_session, org)
    fund_account_id = await db_session.scalar(
        select(FundAccount.id).where(FundAccount.chart_account_id == fund.id)
    )
    revenue = await db_session.scalar(
        select(ChartAccount).where(
            ChartAccount.ledger_id == ledger.id,
            ChartAccount.code == "4101",
        )
    )
    assert fund_account_id and revenue
    creator = authed_client_factory(member_user)
    reviewer_client = authed_client_factory(reviewer)

    budget = await creator.post(
        f"/finance/ledgers/{ledger.id}/budgets",
        json={"period_id": str(period.id), "name": "公開活動預算"},
    )
    submission = await creator.post(
        f"/finance/budgets/{budget.json()['id']}/submissions",
        json={"kind": "initial", "title": "活動初始預算案"},
    )
    node = await creator.post(
        f"/finance/budget-submissions/{submission.json()['id']}/nodes",
        json={"name": "活動印刷"},
    )
    allocation = await creator.post(
        f"/finance/budget-submissions/{submission.json()['id']}/allocations",
        json={
            "node_id": node.json()["id"],
            "amount": 1000,
            "proposing_org_id": str(org.id),
        },
    )
    assert allocation.status_code == 201
    assert (
        await creator.post(f"/finance/budget-submissions/{submission.json()['id']}/submit")
    ).status_code == 200
    assert (
        await reviewer_client.post(
            f"/finance/budget-submissions/{submission.json()['id']}/review",
            json={"status": "approved", "council_approved_on": "2026-08-19"},
        )
    ).status_code == 200

    viewer = await make_user(email="finance-expense-viewer@school.edu")
    await _grant_on_org(db_session, viewer, org, ["finance:view"])
    viewer_client = authed_client_factory(viewer)
    receipt = await creator.post(
        f"/finance/ledgers/{ledger.id}/evidence",
        files={"file": ("文具收據.pdf", b"%PDF-1.4\n%%EOF", "application/pdf")},
    )
    assert receipt.status_code == 201
    direct_expense_body = {
        "allocation_id": allocation.json()["id"],
        "entry_date": "2026-07-18",
        "purpose": "文具採購",
        "items": [
            {"name": "原子筆", "unit_price": 20, "quantity": 3, "unit": "支"},
            {"name": "筆記本", "unit_price": 10, "quantity": 2, "unit": "本"},
        ],
        "evidence": [receipt.json()],
    }
    direct_expense = await creator.post(
        f"/finance/budgets/{budget.json()['id']}/expenses", json=direct_expense_body
    )
    assert direct_expense.status_code == 201
    assert direct_expense.json()["total_amount"] == 80
    assert len(direct_expense.json()["items"]) == 2
    assert len(direct_expense.json()["evidence"]) == 1
    public_receipt_before_publish = await client.get(
        f"/finance/public/budgets/{budget.json()['id']}/expenses/"
        f"{direct_expense.json()['id']}/evidence/{direct_expense.json()['evidence'][0]['id']}"
    )
    assert public_receipt_before_publish.status_code == 404
    forbidden_expense = await viewer_client.post(
        f"/finance/budgets/{budget.json()['id']}/expenses", json=direct_expense_body
    )
    assert forbidden_expense.status_code == 403
    budget_detail = await creator.get(f"/finance/budgets/{budget.json()['id']}")
    assert budget_detail.status_code == 200
    assert budget_detail.json()["expenses"][0]["items"][0]["name"] == "原子筆"
    assert (
        next(item for item in budget_detail.json()["nodes"] if item["id"] == node.json()["id"])[
            "used_amount"
        ]
        == 80
    )

    income = await creator.post(
        f"/finance/ledgers/{ledger.id}/journals",
        json={
            "period_id": str(period.id),
            "entry_date": "2026-07-18",
            "description": "活動報名收入",
            "lines": [
                {"account_id": str(fund.id), "debit": 500},
                {"account_id": str(revenue.id), "credit": 500},
            ],
        },
    )
    assert income.status_code == 201
    submitted_income = await creator.post(f"/finance/journals/{income.json()['id']}/submit")
    assert submitted_income.status_code == 200
    assert (
        await reviewer_client.post(f"/finance/journals/{income.json()['id']}/post")
    ).status_code == 200

    claim = await creator.post(
        f"/finance/ledgers/{ledger.id}/expense-claims",
        json={
            "period_id": str(period.id),
            "entry_date": "2026-07-19",
            "fund_account_id": str(fund_account_id),
            "expense_account_id": str(expense.id),
            "description": "活動海報印刷",
            "proposing_org_id": str(org.id),
            "source_url": "https://private.example/source",
            "note": "內部備註不公開",
            "items": [
                {
                    "name": "海報印刷",
                    "unit_price": 120,
                    "quantity": 2,
                    "budget_node_id": node.json()["id"],
                    "evidence": [receipt.json()],
                },
                {
                    "name": "膠帶",
                    "unit_price": 50,
                    "quantity": 1,
                    "budget_node_id": node.json()["id"],
                },
            ],
        },
    )
    assert claim.status_code == 201
    entry_id = claim.json()["id"]
    unpublished_claim_detail = await client.get(
        f"/finance/public/budgets/{budget.json()['id']}/expense-claims/{entry_id}"
    )
    assert unpublished_claim_detail.status_code == 404
    assert (await reviewer_client.post(f"/finance/journals/{entry_id}/post")).status_code == 200
    assert (
        await reviewer_client.patch(f"/finance/journals/{entry_id}/budget", json={"included": True})
    ).status_code == 200
    assert (
        await reviewer_client.post(f"/finance/journals/{entry_id}/school-payment")
    ).status_code == 200
    assert (await reviewer_client.post(f"/finance/journals/{entry_id}/complete")).status_code == 200

    pending_claim = await creator.post(
        f"/finance/ledgers/{ledger.id}/expense-claims",
        json={
            "period_id": str(period.id),
            "entry_date": "2026-07-21",
            "fund_account_id": str(fund_account_id),
            "expense_account_id": str(expense.id),
            "description": "活動文具支出",
            "items": [
                {
                    "name": "活動文具",
                    "unit_price": 100,
                    "quantity": 1,
                    "budget_node_id": node.json()["id"],
                }
            ],
        },
    )
    assert pending_claim.status_code == 201
    assert (
        await reviewer_client.post(f"/finance/journals/{pending_claim.json()['id']}/post")
    ).status_code == 200

    advance_claim = await creator.post(
        f"/finance/ledgers/{ledger.id}/expense-claims",
        json={
            "period_id": str(period.id),
            "entry_date": "2026-07-20",
            "fund_account_id": str(fund_account_id),
            "expense_account_id": str(expense.id),
            "description": "活動茶點代墊",
            "payment_method": "advance",
            "advanced_by_id": str(member_user.id),
            "items": [
                {
                    "name": "活動茶點",
                    "unit_price": 60,
                    "quantity": 1,
                    "budget_node_id": node.json()["id"],
                }
            ],
        },
    )
    assert advance_claim.status_code == 201
    assert (
        await reviewer_client.post(f"/finance/journals/{advance_claim.json()['id']}/post")
    ).status_code == 200

    totals_path = f"/finance/public/budgets/{budget.json()['id']}/totals"
    assert (await client.get(totals_path)).status_code == 404
    assert (await client.get("/finance/public/expenses")).json() == []

    published = await reviewer_client.patch(
        f"/finance/budgets/{budget.json()['id']}/publication",
        json={"is_public": True},
    )
    assert published.status_code == 200

    totals = await client.get(totals_path)
    assert totals.status_code == 200
    assert totals.json() == {
        "budget_income_total": 0,
        "budget_expense_total": 530,
        "accounting_income_total": 500,
        "accounting_expense_total": 450,
    }
    records = await client.get("/finance/public/expenses")
    assert records.status_code == 200
    record = next(item for item in records.json() if item["purpose"] == "活動海報印刷")
    assert record["claim_id"] == entry_id
    assert record == {
        "id": record["id"],
        "claim_id": entry_id,
        "budget_id": budget.json()["id"],
        "entry_date": "2026-07-19",
        "purpose": "活動海報印刷",
        "item_name": "海報印刷",
        "amount": 240,
        "quantity": 2.0,
        "unit": "項",
        "unit_price": 120,
        "budget_name": "公開活動預算",
        "budget_item": "活動印刷",
        "payment_method": "direct",
        "status": "spent",
        "evidence": [],
    }
    claim_detail = await client.get(
        f"/finance/public/budgets/{budget.json()['id']}/expense-claims/{entry_id}"
    )
    assert claim_detail.status_code == 200
    claim_detail_body = claim_detail.json()
    assert claim_detail_body["department_name"] == org.name
    assert claim_detail_body["reporter_name"] == member_user.display_name
    assert claim_detail_body["entry_date"] == "2026-07-19"
    assert claim_detail_body["reported_at"]
    assert claim_detail_body["paid_at"]
    assert claim_detail_body["total_amount"] == 290
    assert {item["name"] for item in claim_detail_body["items"]} == {"海報印刷", "膠帶"}
    claim_receipt_item = next(
        item for item in claim_detail_body["items"] if item["name"] == "海報印刷"
    )
    assert claim_receipt_item["evidence"][0]["filename"] == "文具收據.pdf"
    claim_evidence_url = claim_receipt_item["evidence"][0]["url"]
    assert (await client.get(claim_evidence_url)).status_code == 200
    assert "created_by_id" not in claim_detail_body
    assert "source_url" not in claim_detail_body
    assert "note" not in claim_detail_body
    statuses = {item["purpose"]: item["status"] for item in records.json()}
    assert statuses == {
        "活動文具支出": "pending",
        "活動茶點代墊": "awaiting_reimbursement",
        "活動海報印刷": "spent",
        "文具採購": "spent",
    }
    for item in records.json():
        assert "created_by_id" not in item
        assert "advanced_by_id" not in item
        assert "source_url" not in item
        assert "note" not in item
    direct_public_item = next(item for item in records.json() if item["purpose"] == "文具採購")
    assert direct_public_item["evidence"][0]["filename"] == "文具收據.pdf"
    assert direct_public_item["evidence"][0]["url"].startswith(
        f"/finance/public/budgets/{budget.json()['id']}/expenses/"
    )
    public_detail = await client.get(f"/finance/public/budgets/{budget.json()['id']}")
    assert public_detail.status_code == 200
    public_expenses = public_detail.json()["expenses"]
    direct_public_expense = next(
        expense for expense in public_expenses if expense["purpose"] == "文具採購"
    )
    assert direct_public_expense["items"][0]["name"] == "原子筆"
    assert direct_public_expense["created_at"]
    assert "operator_name" not in direct_public_expense
    public_receipt_url = direct_public_expense["evidence"][0]["url"]
    public_receipt = await client.get(public_receipt_url)
    assert public_receipt.status_code == 200
    settlement = await reviewer_client.get(
        f"/finance/ledgers/{ledger.id}/periods/{period.id}/settlement"
    )
    assert settlement.status_code == 200
    assert settlement.json()["settled_total"] == 370


async def test_expense_workflow_tracks_review_procurement_payment_and_budget(
    db_session, member_user, make_user, authed_client_factory
) -> None:
    reviewer = await make_user(email="finance-reviewer@school.edu")
    org = await _grant_many(
        db_session,
        [member_user, reviewer],
        [
            "finance:expense_claim",
            "finance:view",
            "finance:review",
            "finance:procurement",
            "finance:school_payment",
            "finance:budget",
            "finance:budget_review",
        ],
    )
    ledger, period, fund, expense = await _make_ledger(db_session, org)
    fund_account_id = await db_session.scalar(
        select(FundAccount.id).where(FundAccount.chart_account_id == fund.id)
    )
    creator_client = authed_client_factory(member_user)
    reviewer_client = authed_client_factory(reviewer)

    budget = await creator_client.post(
        f"/finance/ledgers/{ledger.id}/budgets",
        json={"period_id": str(period.id), "name": "文具預算"},
    )
    submission = await creator_client.post(
        f"/finance/budgets/{budget.json()['id']}/submissions",
        json={"kind": "initial", "title": "文具初始預算案"},
    )
    node = await creator_client.post(
        f"/finance/budget-submissions/{submission.json()['id']}/nodes",
        json={"name": "文具購買"},
    )
    allocation = await creator_client.post(
        f"/finance/budget-submissions/{submission.json()['id']}/allocations",
        json={
            "node_id": node.json()["id"],
            "quantity": 2.5,
            "unit": "盒",
            "unit_price": 120,
            "proposing_org_id": str(org.id),
        },
    )
    assert allocation.status_code == 201
    assert allocation.json()["amount"] == 300
    assert allocation.json()["unit"] == "盒"
    assert allocation.json()["quantity"] == 2.5
    assert (
        await creator_client.post(f"/finance/budget-submissions/{submission.json()['id']}/submit")
    ).status_code == 200
    assert (
        await reviewer_client.post(
            f"/finance/budget-submissions/{submission.json()['id']}/review",
            json={"status": "approved", "council_approved_on": "2026-08-19"},
        )
    ).status_code == 200

    created = await creator_client.post(
        f"/finance/ledgers/{ledger.id}/expense-claims",
        json={
            "period_id": str(period.id),
            "entry_date": "2026-07-18",
            "fund_account_id": str(fund_account_id),
            "expense_account_id": str(expense.id),
            "description": "校商文具採購",
            "source_url": "https://vendor.example/quote/123",
            "items": [
                {
                    "name": "原子筆",
                    "unit_price": 120,
                    "quantity": 2,
                    "unit": "支",
                    "budget_node_id": node.json()["id"],
                    "evidence": [
                        {
                            "storage_key": f"finance/evidence/{ledger.id}/{'a' * 32}.pdf",
                            "filename": "receipt.pdf",
                            "content_type": "application/pdf",
                            "file_size": 100,
                        }
                    ],
                }
            ],
        },
    )
    assert created.status_code == 201
    entry_id = created.json()["id"]
    assert created.json()["claim_status"] == "pending_review"
    assert created.json()["payment_status"] == "unpaid"
    assert created.json()["budget_included"] is False

    posted = await reviewer_client.post(f"/finance/journals/{entry_id}/post")
    assert posted.status_code == 200
    assert posted.json()["claim_status"] == "approved"

    procurement = await reviewer_client.patch(
        f"/finance/journals/{entry_id}/procurement",
        json={"status": ExpenseProcurementStatus.REQUESTED},
    )
    assert procurement.status_code == 400

    budget = await reviewer_client.patch(
        f"/finance/journals/{entry_id}/budget", json={"included": True}
    )
    assert budget.status_code == 200
    assert budget.json()["budget_included"] is True

    updated = await creator_client.patch(
        f"/finance/journals/{entry_id}/expense-claim",
        json={
            "period_id": str(period.id),
            "entry_date": "2026-07-18",
            "fund_account_id": str(fund_account_id),
            "expense_account_id": str(expense.id),
            "description": "校商文具採購（修正）",
            "items": [
                {
                    "name": "原子筆",
                    "unit_price": 100,
                    "quantity": 1,
                    "unit": "支",
                    "budget_node_id": node.json()["id"],
                    "evidence": [
                        {
                            "storage_key": f"finance/evidence/{ledger.id}/{'a' * 32}.pdf",
                            "filename": "receipt.pdf",
                            "content_type": "application/pdf",
                            "file_size": 100,
                        }
                    ],
                }
            ],
        },
    )
    assert updated.status_code == 200
    assert updated.json()["status"] == "pending_review"
    assert updated.json()["claim_status"] == "pending_review"
    assert updated.json()["reviewed_by_id"] is None
    assert updated.json()["posted_at"] is None
    assert updated.json()["budget_included"] is False
    assert updated.json()["lines"][0]["debit"] == 100

    reposted = await reviewer_client.post(f"/finance/journals/{entry_id}/post")
    assert reposted.status_code == 200
    assert reposted.json()["claim_status"] == "approved"
    budget = await reviewer_client.patch(
        f"/finance/journals/{entry_id}/budget", json={"included": True}
    )
    assert budget.status_code == 200
    assert budget.json()["budget_included"] is True

    procurement = await reviewer_client.patch(
        f"/finance/journals/{entry_id}/procurement",
        json={"status": ExpenseProcurementStatus.REQUESTED},
    )
    assert procurement.status_code == 200
    assert procurement.json()["procurement_status"] == "requested"

    paid = await reviewer_client.post(f"/finance/journals/{entry_id}/school-payment")
    assert paid.status_code == 200
    assert paid.json()["payment_status"] == ExpensePaymentStatus.SCHOOL_PAID

    completed = await reviewer_client.post(f"/finance/journals/{entry_id}/complete")
    assert completed.status_code == 200
    assert completed.json()["claim_status"] == "completed"
    settlement = await reviewer_client.get(
        f"/finance/ledgers/{ledger.id}/periods/{period.id}/settlement"
    )
    assert settlement.status_code == 200
    assert settlement.json()["budgeted_total"] == 300
    assert settlement.json()["settled_total"] == 100
    assert settlement.json()["unsettled_claim_count"] == 0

    duplicate_payment = await reviewer_client.post(f"/finance/journals/{entry_id}/school-payment")
    assert duplicate_payment.status_code == 400


async def test_expense_workflow_action_requires_special_permission(
    db_session, member_user, authed_client_factory
) -> None:
    org = await _grant(db_session, member_user, "finance:expense_claim")
    ledger, period, fund, expense = await _make_ledger(db_session, org)
    fund_account_id = await db_session.scalar(
        select(FundAccount.id).where(FundAccount.chart_account_id == fund.id)
    )
    ac = authed_client_factory(member_user)
    created = await ac.post(
        f"/finance/ledgers/{ledger.id}/expense-claims",
        json={
            "period_id": str(period.id),
            "entry_date": "2026-07-18",
            "fund_account_id": str(fund_account_id),
            "expense_account_id": str(expense.id),
            "description": "未授權狀態操作",
            "items": [
                {
                    "name": "資料夾",
                    "unit_price": 80,
                    "quantity": 1,
                    "budget_exception_note": "尚未編列",
                }
            ],
        },
    )

    response = await ac.patch(
        f"/finance/journals/{created.json()['id']}/procurement",
        json={"status": ExpenseProcurementStatus.REQUESTED},
    )
    assert response.status_code == 403


async def test_shared_budget_submission_tracks_hierarchy_and_internal_review(
    db_session, member_user, make_user, authed_client_factory
) -> None:
    reviewer = await make_user(email="budget-reviewer@school.edu")
    proposer = await make_user(email="budget-proposer@school.edu")
    viewer = await make_user(email="budget-viewer@school.edu")
    org = await _grant_many(
        db_session,
        [member_user, reviewer],
        ["finance:view", "finance:budget", "finance:budget_propose", "finance:budget_review"],
    )
    ledger, period, _, _ = await _make_ledger(db_session, org)
    await _grant_on_org(db_session, proposer, org, ["finance:view", "finance:budget_propose"])
    await _grant_on_org(db_session, viewer, org, ["finance:view"])
    creator = authed_client_factory(member_user)
    reviewer_client = authed_client_factory(reviewer)
    proposer_client = authed_client_factory(proposer)
    viewer_client = authed_client_factory(viewer)

    budget = await creator.post(
        f"/finance/ledgers/{ledger.id}/budgets",
        json={"period_id": str(period.id), "name": "115 學年度共同預算"},
    )
    assert budget.status_code == 201
    submission = await creator.post(
        f"/finance/budgets/{budget.json()['id']}/submissions",
        json={"kind": "initial", "title": "初始預算案"},
    )
    assert submission.status_code == 201
    category = await creator.post(
        f"/finance/budget-submissions/{submission.json()['id']}/nodes",
        json={"name": "行政庶務"},
    )
    leaf = await creator.post(
        f"/finance/budget-submissions/{submission.json()['id']}/nodes",
        json={"parent_id": category.json()["id"], "name": "文具購買"},
    )
    allocation = await creator.post(
        f"/finance/budget-submissions/{submission.json()['id']}/allocations",
        json={
            "node_id": leaf.json()["id"],
            "quantity": 25,
            "unit": "件",
            "unit_price": 200,
            "proposing_org_id": str(org.id),
        },
    )
    assert allocation.status_code == 201
    manager_correction = await reviewer_client.patch(
        f"/finance/budget-submissions/{submission.json()['id']}/allocations/"
        f"{allocation.json()['id']}",
        json={
            "node_id": leaf.json()["id"],
            "quantity": 25,
            "unit": "件",
            "unit_price": 200,
            "proposing_org_id": str(org.id),
            "note": "由預算幹部接手確認",
        },
    )
    assert manager_correction.status_code == 200
    uploaded = await creator.post(
        f"/finance/ledgers/{ledger.id}/evidence",
        files={"file": ("估價單.pdf", b"%PDF-1.4\n%%EOF", "application/pdf")},
    )
    assert uploaded.status_code == 201
    evidence = await creator.post(
        f"/finance/budget-allocations/{allocation.json()['id']}/evidence",
        json={**uploaded.json(), "note": "廠商估價單"},
    )
    assert evidence.status_code == 201
    assert evidence.json()["filename"] == "估價單.pdf"
    unauthorized_evidence = await proposer_client.post(
        f"/finance/budget-allocations/{allocation.json()['id']}/evidence",
        json=uploaded.json(),
    )
    assert unauthorized_evidence.status_code == 403
    viewer_detail = await viewer_client.get(f"/finance/budgets/{budget.json()['id']}")
    assert viewer_detail.status_code == 200
    assert viewer_detail.json()["allocations"][0]["evidence"] == []
    assert (await viewer_client.get(evidence.json()["url"])).status_code == 403
    downloaded = await creator.get(evidence.json()["url"])
    assert downloaded.status_code == 200
    submitted = await creator.post(f"/finance/budget-submissions/{submission.json()['id']}/submit")
    assert submitted.json()["status"] == "submitted"
    approved = await creator.post(
        f"/finance/budget-submissions/{submission.json()['id']}/review",
        json={"status": "approved", "council_approved_on": "2026-08-19"},
    )
    assert approved.json()["status"] == "approved"
    detail = await creator.get(f"/finance/budgets/{budget.json()['id']}")
    assert detail.status_code == 200
    leaf_detail = next(item for item in detail.json()["nodes"] if item["id"] == leaf.json()["id"])
    assert leaf_detail["allocated_amount"] == 5000
    assert detail.json()["allocations"][0]["evidence"][0]["note"] == "廠商估價單"

    other_department = Org(name="行政部")
    db_session.add(other_department)
    await db_session.flush()
    forbidden_department_update = await viewer_client.patch(
        f"/finance/budget-allocations/{allocation.json()['id']}",
        json={"proposing_org_id": str(other_department.id), "reason": "不應允許"},
    )
    assert forbidden_department_update.status_code == 403
    revised = await creator.patch(
        f"/finance/budget-allocations/{allocation.json()['id']}",
        json={
            "quantity": 30,
            "unit": "件",
            "unit_price": 200,
            "amount": 6000,
            "proposing_org_id": str(other_department.id),
            "note": "依核准數量修正",
            "reason": "議決增列五件",
        },
    )
    assert revised.status_code == 200
    assert revised.json()["amount"] == 6000
    assert revised.json()["proposing_org_id"] == str(other_department.id)
    published = await reviewer_client.patch(
        f"/finance/budgets/{budget.json()['id']}/publication",
        json={"is_public": True},
    )
    assert published.status_code == 200
    assert published.json()["is_public"] is True
    public_list = await creator.get("/finance/public/budgets")
    assert public_list.status_code == 200
    assert public_list.json()[0]["id"] == budget.json()["id"]
    public_detail = await creator.get(f"/finance/public/budgets/{budget.json()['id']}")
    assert public_detail.status_code == 200
    assert public_detail.json()["allocations"][0]["unit"] == "件"
    assert public_detail.json()["allocations"][0]["amount"] == 6000
    assert "proposed_by_id" not in public_detail.json()["allocations"][0]
    assert "evidence" not in public_detail.json()["allocations"][0]


async def test_budget_drafts_can_be_edited_and_deleted_by_their_creator(
    db_session, member_user, make_user, authed_client_factory
) -> None:
    proposer = await make_user(email="budget-other-proposer@school.edu")
    viewer = await make_user(email="budget-draft-viewer@school.edu")
    org = await _grant_many(
        db_session,
        [member_user],
        ["finance:view", "finance:budget", "finance:budget_propose"],
    )
    await _grant_on_org(db_session, proposer, org, ["finance:budget_propose"])
    await _grant_on_org(db_session, viewer, org, ["finance:view"])
    ledger, period, _, _ = await _make_ledger(db_session, org)
    creator_client = authed_client_factory(member_user)
    proposer_client = authed_client_factory(proposer)
    viewer_client = authed_client_factory(viewer)

    budget = await creator_client.post(
        f"/finance/ledgers/{ledger.id}/budgets",
        json={"period_id": str(period.id), "name": "可編輯草案測試"},
    )
    renamed_budget = await creator_client.patch(
        f"/finance/budgets/{budget.json()['id']}", json={"name": "已編輯共同預算"}
    )
    assert renamed_budget.status_code == 200
    assert renamed_budget.json()["name"] == "已編輯共同預算"
    assert (
        await viewer_client.patch(
            f"/finance/budgets/{budget.json()['id']}", json={"name": "無權修改"}
        )
    ).status_code == 403
    submission = await creator_client.post(
        f"/finance/budgets/{budget.json()['id']}/submissions",
        json={"kind": "initial", "title": "原始草案名稱"},
    )
    node = await creator_client.post(
        f"/finance/budget-submissions/{submission.json()['id']}/nodes",
        json={"name": "行政支出"},
    )
    allocation = await creator_client.post(
        f"/finance/budget-submissions/{submission.json()['id']}/allocations",
        json={
            "node_id": node.json()["id"],
            "amount": 500,
            "proposing_org_id": str(org.id),
        },
    )
    submission_id = submission.json()["id"]
    allocation_id = allocation.json()["id"]
    title_update = await creator_client.patch(
        f"/finance/budget-submissions/{submission_id}",
        json={"title": "已修改草案名稱"},
    )
    assert title_update.status_code == 200
    assert title_update.json()["title"] == "已修改草案名稱"
    assert (
        await proposer_client.patch(
            f"/finance/budget-submissions/{submission_id}", json={"title": "越權修改"}
        )
    ).status_code == 403
    assert (
        await proposer_client.delete(
            f"/finance/budget-submissions/{submission_id}/allocations/{allocation_id}"
        )
    ).status_code == 403
    assert (
        await viewer_client.delete(f"/finance/budget-submissions/{submission_id}")
    ).status_code == 403
    remaining_allocation = await creator_client.post(
        f"/finance/budget-submissions/{submission_id}/allocations",
        json={
            "node_id": node.json()["id"],
            "amount": 300,
            "proposing_org_id": str(org.id),
        },
    )
    assert remaining_allocation.status_code == 201
    deleted_allocation = await creator_client.delete(
        f"/finance/budget-submissions/{submission_id}/allocations/{allocation_id}"
    )
    assert deleted_allocation.status_code == 204
    assert await db_session.get(FinanceBudgetAllocation, uuid.UUID(allocation_id)) is None
    detail = await creator_client.get(f"/finance/budgets/{budget.json()['id']}")
    assert [item["id"] for item in detail.json()["allocations"]] == [
        remaining_allocation.json()["id"]
    ]
    deleted_submission = await creator_client.delete(f"/finance/budget-submissions/{submission_id}")
    assert deleted_submission.status_code == 204
    assert await db_session.get(FinanceBudgetSubmission, uuid.UUID(submission_id)) is None
    assert (
        await db_session.scalar(
            select(FinanceBudgetAllocation.id).where(
                FinanceBudgetAllocation.submission_id == uuid.UUID(submission_id)
            )
        )
        is None
    )
    after_delete = (await creator_client.get(f"/finance/budgets/{budget.json()['id']}")).json()
    assert after_delete["submissions"] == []
    assert after_delete["allocations"] == []
    assert after_delete["nodes"] == []


async def test_budget_exports_preserve_scope_and_advance_privacy(
    db_session, member_user, make_user, client, authed_client_factory
) -> None:
    org = await _grant_many(
        db_session, [member_user], ["finance:budget", "finance:view", "finance:record"]
    )
    ledger, period, _, _ = await _make_ledger(db_session, org)
    actor = authed_client_factory(member_user)
    imported = await actor.post(
        f"/finance/ledgers/{ledger.id}/budgets/import",
        data={
            "period_id": str(period.id),
            "name": "測試整合總表",
            "council_approved_on": "2026-08-19",
        },
        files={"file": ("追加.xlsx", _colored_budget_workbook())},
    )
    assert imported.status_code == 201
    budget_id = imported.json()["budget"]["id"]
    detail = (await actor.get(f"/finance/budgets/{budget_id}")).json()
    allocation_id = detail["allocations"][0]["id"]
    expense_ids = []
    for name, amount in (("測試代墊人甲", 80), ("測試代墊人甲", 120), ("測試代墊人乙", 75)):
        response = await actor.post(
            f"/finance/budgets/{budget_id}/expenses",
            json={
                "allocation_id": allocation_id,
                "entry_date": "2026-08-20",
                "purpose": f"採購 {amount}",
                "total_amount": amount,
                "advanced_by_name": name,
                "items": (
                    [{"name": "分項採購", "quantity": 2, "unit": "件", "unit_price": 60}]
                    if amount == 120
                    else []
                ),
            },
        )
        assert response.status_code == 201
        assert response.json()["advanced_by_name"] == name
        expense_ids.append(response.json()["id"])
    normal = await actor.post(
        f"/finance/budgets/{budget_id}/expenses",
        json={
            "allocation_id": allocation_id,
            "entry_date": "2026-08-20",
            "purpose": "直接支付",
            "total_amount": 50,
        },
    )
    assert normal.status_code == 201

    outsider = await make_user(email="finance-export-outsider@school.edu")
    await _grant_many(db_session, [outsider], ["finance:view", "finance:budget"])
    outsider_client = authed_client_factory(outsider)
    export_path = f"/finance/budgets/{budget_id}/export.xlsx"
    assert (await client.get(export_path)).status_code == 401
    assert (await outsider_client.get(export_path)).status_code == 403
    exported = await actor.get(export_path)
    assert exported.status_code == 200
    workbook = load_workbook(BytesIO(exported.content))
    assert workbook.sheetnames == ["預算總表", "本次新增"]
    expenses, incomes, _ = _parse_budget_workbook(exported.content)
    assert sum(row["amount"] for row in expenses) == 200
    assert sum(row["amount"] for row in incomes) == 500
    assert incomes[0]["is_new"] is True
    public = (await client.get(f"/finance/public/budgets/{budget_id}")).json()
    assert "advanced_by_name" not in str(public)
    assert "測試代墊人甲" not in str(public)

    income_id = detail["income_items"][0]["id"]
    income_path = f"/finance/budgets/{budget_id}/income-items/{income_id}"
    assert (await outsider_client.patch(income_path, json={"amount": 700})).status_code == 403
    assert (await client.patch(income_path, json={"amount": 700})).status_code == 401
    updated = await actor.patch(income_path, json={"amount": 700, "note": None})
    assert updated.status_code == 200
    assert updated.json()["amount"] == 700
    assert updated.json()["note"] is None
    assert (await actor.patch(income_path, json={"amount": 0})).status_code == 422
    cleared = await actor.patch(
        f"/finance/budgets/{budget_id}/expenses/{expense_ids[0]}",
        json={
            "allocation_id": allocation_id,
            "entry_date": "2026-08-20",
            "purpose": "已改為直接支付",
            "total_amount": 80,
            "advanced_by_name": None,
        },
    )
    assert cleared.status_code == 200
    assert cleared.json()["advanced_by_name"] is None


async def test_additions_import_remains_additive_after_full_snapshot(
    db_session, member_user, authed_client_factory
) -> None:
    org = await _grant_many(db_session, [member_user], ["finance:budget", "finance:view"])
    ledger, period, _, _ = await _make_ledger(db_session, org)
    actor = authed_client_factory(member_user)
    data = {"period_id": str(period.id), "name": "總表", "council_approved_on": "2026-08-19"}
    initial = await actor.post(
        f"/finance/ledgers/{ledger.id}/budgets/import",
        data=data,
        files={"file": ("總表.xlsx", _colored_budget_workbook())},
    )
    assert initial.status_code == 201
    budget_id = initial.json()["budget"]["id"]
    data.update({"budget_id": budget_id, "full_snapshot": "false"})
    additional = await actor.post(
        f"/finance/ledgers/{ledger.id}/budgets/import",
        data=data,
        files={"file": ("追加.xlsx", _colored_budget_workbook())},
    )
    assert additional.status_code == 201
    assert additional.json()["submission"]["is_full_snapshot"] is False
    assert additional.json()["allocations_created"] == 0
    assert additional.json()["income_items_created"] == 1
    exported = await actor.get(f"/finance/budgets/{budget_id}/export.xlsx")
    expenses, incomes, _ = _parse_budget_workbook(exported.content)
    assert sum(row["amount"] for row in expenses) == 200
    assert sum(row["amount"] for row in incomes) == 1000


def _budget_workbook_with_expense_amount(amount: int) -> bytes:
    workbook = load_workbook(BytesIO(_colored_budget_workbook()))
    workbook["預算總表"]["C2"] = f"{amount // 100}包"
    workbook["預算總表"]["E2"] = amount
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


async def test_current_budget_plan_drives_detail_public_export_and_settlement(
    db_session, member_user, authed_client_factory
) -> None:
    org = await _grant_many(db_session, [member_user], ["finance:budget", "finance:view"])
    ledger, period, _, _ = await _make_ledger(db_session, org)
    actor = authed_client_factory(member_user)
    endpoint = f"/finance/ledgers/{ledger.id}/budgets/import"
    form = {"period_id": str(period.id), "name": "共同預算", "council_approved_on": "2026-08-19"}
    initial = await actor.post(
        endpoint, data=form, files={"file": ("初始.xlsx", _colored_budget_workbook())}
    )
    assert initial.status_code == 201
    budget_id = initial.json()["budget"]["id"]
    detail = (await actor.get(f"/finance/budgets/{budget_id}")).json()
    old_allocation_id = detail["allocations"][0]["id"]
    expense = await actor.post(
        f"/finance/budgets/{budget_id}/expenses",
        json={
            "allocation_id": old_allocation_id,
            "entry_date": "2026-08-20",
            "purpose": "歷史核銷",
            "total_amount": 90,
        },
    )
    assert expense.status_code == 201
    form["budget_id"] = budget_id
    replacement = await actor.post(
        endpoint,
        data=form,
        files={"file": ("新版總表.xlsx", _budget_workbook_with_expense_amount(400))},
    )
    assert replacement.status_code == 201
    detail = (await actor.get(f"/finance/budgets/{budget_id}")).json()
    assert detail["current_plan"]["changes"] == [
        {"name": "行政／影印紙（支出）", "before": 200, "after": 400}
    ]
    additions = await actor.post(
        endpoint,
        data={**form, "full_snapshot": "false"},
        files={"file": ("追加收入.xlsx", _colored_budget_workbook())},
    )
    assert additions.status_code == 201
    detail = (await actor.get(f"/finance/budgets/{budget_id}")).json()
    plan = detail["current_plan"]
    assert plan["submission_ids"] == [
        replacement.json()["submission"]["id"],
        additions.json()["submission"]["id"],
    ]
    assert len(detail["allocations"]) == 2  # Full history remains available to the editor.
    assert old_allocation_id not in plan["allocation_ids"]
    assert plan["historical_expense_allocations"] == {expense.json()["id"]: old_allocation_id}
    assert plan["changes"] == [{"name": "活動／報名費（收入）", "before": 500, "after": 1000}]
    planned_expenses = sum(row["amount"] for row in plan["rows"] if not row["income"])
    planned_income = sum(row["amount"] for row in plan["rows"] if row["income"])
    assert planned_expenses == sum(node["allocated_amount"] for node in detail["nodes"]) == 400
    assert planned_income == 1000
    public = (await actor.get(f"/finance/public/budgets/{budget_id}")).json()
    assert {item["id"] for item in public["allocations"]} == set(plan["allocation_ids"])
    assert public["expenses"][0]["id"] == expense.json()["id"]
    exported = await actor.get(f"/finance/budgets/{budget_id}/export.xlsx")
    assert exported.status_code == 200
    expenses, incomes, _ = _parse_budget_workbook(exported.content)
    assert sum(row["amount"] for row in expenses) == planned_expenses
    assert sum(row["amount"] for row in incomes) == planned_income
    settlement = await actor.get(f"/finance/ledgers/{ledger.id}/periods/{period.id}/settlement")
    assert settlement.status_code == 200
    assert settlement.json()["budgeted_total"] == planned_expenses
    assert settlement.json()["settled_total"] == 90


async def test_expense_can_keep_its_original_history_but_cannot_choose_other_old_allocations(
    db_session, member_user, make_user, client, authed_client_factory
) -> None:
    org = await _grant_many(db_session, [member_user], ["finance:budget", "finance:view"])
    ledger, period, _, _ = await _make_ledger(db_session, org)
    actor = authed_client_factory(member_user)
    endpoint = f"/finance/ledgers/{ledger.id}/budgets/import"
    form = {"period_id": str(period.id), "name": "共同預算", "council_approved_on": "2026-08-19"}
    imported = await actor.post(
        endpoint, data=form, files={"file": ("初始.xlsx", _colored_budget_workbook())}
    )
    assert imported.status_code == 201
    budget_id = imported.json()["budget"]["id"]
    expense_path = f"/finance/budgets/{budget_id}/expenses"
    original = (await actor.get(f"/finance/budgets/{budget_id}")).json()["allocations"][0]["id"]
    body = {
        "allocation_id": original,
        "entry_date": "2026-08-20",
        "purpose": "先前登錄的支出",
        "total_amount": 90,
    }
    expense = await actor.post(expense_path, json=body)
    assert expense.status_code == 201
    historical_ids = [original]
    for amount in (300, 400):
        replacement = await actor.post(
            endpoint,
            data={**form, "budget_id": budget_id},
            files={"file": ("新版.xlsx", _budget_workbook_with_expense_amount(amount))},
        )
        assert replacement.status_code == 201
        detail = (await actor.get(f"/finance/budgets/{budget_id}")).json()
        historical_ids.append(detail["current_plan"]["allocation_ids"][0])
    _, unrelated_old, current = historical_ids
    assert (await actor.post(expense_path, json=body)).status_code == 400
    update_path = f"{expense_path}/{expense.json()['id']}"
    assert (
        await actor.patch(update_path, json={**body, "allocation_id": unrelated_old})
    ).status_code == 400
    preserved = await actor.patch(update_path, json={**body, "purpose": "補正歷史支出"})
    assert preserved.status_code == 200
    assert preserved.json()["allocation_id"] == original
    assert (
        await actor.post(expense_path, json={**body, "allocation_id": current})
    ).status_code == 201
    assert (await client.post(expense_path, json=body)).status_code == 401
    outsider = await make_user(email="budget-other-ledger@school.edu")
    await _grant_many(db_session, [outsider], ["finance:budget", "finance:view"])
    assert (await authed_client_factory(outsider).patch(update_path, json=body)).status_code == 403


@pytest.mark.parametrize("status", ["draft", "submitted", "returned", "rejected"])
async def test_unapproved_full_snapshot_does_not_replace_current_plan(
    db_session, member_user, authed_client_factory, status
) -> None:
    org = await _grant_many(db_session, [member_user], ["finance:budget", "finance:view"])
    ledger, period, _, _ = await _make_ledger(db_session, org)
    actor = authed_client_factory(member_user)
    imported = await actor.post(
        f"/finance/ledgers/{ledger.id}/budgets/import",
        data={"period_id": str(period.id), "name": "共同預算", "council_approved_on": "2026-08-19"},
        files={"file": ("初始.xlsx", _colored_budget_workbook())},
    )
    assert imported.status_code == 201
    budget_id = imported.json()["budget"]["id"]
    detail = (await actor.get(f"/finance/budgets/{budget_id}")).json()
    submission = FinanceBudgetSubmission(
        budget_id=uuid.UUID(budget_id),
        kind="supplemental",
        title="尚未核定的完整總表",
        status=BudgetSubmissionStatus(status),
        is_full_snapshot=True,
        created_by_id=member_user.id,
        created_at=datetime.now(UTC) + timedelta(seconds=1),
    )
    db_session.add(submission)
    await db_session.flush()
    db_session.add(
        FinanceBudgetAllocation(
            submission_id=submission.id,
            node_id=uuid.UUID(detail["allocations"][0]["node_id"]),
            amount=900,
            proposed_by_id=member_user.id,
            proposing_org_id=org.id,
        )
    )
    await db_session.flush()
    after = (await actor.get(f"/finance/budgets/{budget_id}")).json()
    assert after["current_plan"] == detail["current_plan"]
    assert len(after["submissions"]) == 2
    assert len(after["allocations"]) == 2


def test_signed_budget_workbook_uses_signs_and_the_updated_total_sheet() -> None:
    workbook = Workbook()
    workbook.active.title = "說明"
    workbook.active.append(["這頁不是預算資料"])
    sheet = workbook.create_sheet("更新後總預算")
    sheet.append([None, "項目", "細項", "數量", "單價", "總額(含稅)", "項目總額", "備註"])
    sheet.append([None, "活動", "校商收入", "1式", 21630, 21630, None, ""])
    sheet.append([None, "行政", "名片", "2.5盒", -245, -612.5, None, "依原檔總額"])
    sheet.append([None, None, "貼紙", "10張", -28.4, -280, None, ""])
    sheet.merge_cells("B3:B4")
    # A legacy fill must not turn a negative amount into income in a signed workbook.
    sheet["F3"].fill = PatternFill("solid", fgColor="D9EAD3")
    output = BytesIO()
    workbook.save(output)
    expenses, incomes, skipped = _parse_budget_workbook(output.getvalue())
    assert [row["amount"] for row in expenses] == [613, 280]
    assert [row["category"] for row in expenses] == ["行政", "行政"]
    assert expenses[0]["quantity"] == 2.5
    assert expenses[1]["unit_price"] is None
    assert [row["amount"] for row in incomes] == [21630]
    assert skipped == []


async def test_direct_budget_income_survives_upload_and_is_public_without_internal_notes(
    db_session, member_user, authed_client_factory
) -> None:
    org = await _grant_many(
        db_session, [member_user], ["finance:view", "finance:budget", "finance:record"]
    )
    ledger, period, _, _ = await _make_ledger(db_session, org)
    actor = authed_client_factory(member_user)
    endpoint = f"/finance/ledgers/{ledger.id}/budgets/import"
    form = {"period_id": str(period.id), "name": "學期預算"}
    uploaded = await actor.post(
        endpoint, data=form, files={"file": ("預算.xlsx", _colored_budget_workbook())}
    )
    assert uploaded.status_code == 201
    budget_id = uploaded.json()["budget"]["id"]
    detail = (await actor.get(f"/finance/budgets/{budget_id}")).json()
    income_id = detail["income_items"][0]["id"]
    record_path = f"/finance/budgets/{budget_id}/income-records"
    recorded = await actor.post(
        record_path,
        json={
            "income_item_id": income_id,
            "amount": 200,
            "entry_date": "2026-08-20",
            "note": "內部收款備註",
        },
    )
    assert recorded.status_code == 201
    record_id = recorded.json()["id"]
    public = (await actor.get(f"/finance/public/budgets/{budget_id}")).json()
    assert public["income_items"][0]["amount"] == 500
    assert public["income_records"][0]["amount"] == 200
    assert "note" not in public["income_records"][0]
    assert public["income_records"][0]["income_item_id"] == income_id
    assert "recorded_by_id" not in public["income_records"][0]
    assert (await actor.get(f"/finance/public/budgets/{budget_id}/totals")).json()[
        "budget_income_total"
    ] == 200

    # The server finds the existing period's budget without a client-supplied budget_id.
    updated = await actor.post(
        endpoint, data=form, files={"file": ("新版.xlsx", _colored_budget_workbook())}
    )
    assert updated.status_code == 201
    assert updated.json()["budget"]["id"] == budget_id
    detail = (await actor.get(f"/finance/budgets/{budget_id}")).json()
    assert detail["income_records"][0]["income_item_id"] == income_id
    assert len(detail["current_plan"]["rows"]) == 2
    correction = await actor.patch(
        f"{record_path}/{record_id}", json={"amount": 250, "entry_date": "2026-08-21", "note": None}
    )
    assert correction.status_code == 200
    assert correction.json()["note"] is None
    assert (await actor.get(f"/finance/public/budgets/{budget_id}/totals")).json()[
        "budget_income_total"
    ] == 250

    period.is_closed = True
    await db_session.flush()
    assert (
        await actor.post(
            endpoint, data=form, files={"file": ("新版.xlsx", _colored_budget_workbook())}
        )
    ).status_code == 400
    assert (
        await actor.patch(
            f"{record_path}/{record_id}", json={"amount": 300, "entry_date": "2026-08-21"}
        )
    ).status_code == 400


async def test_direct_budget_income_enforces_permissions_dates_and_budget_scope(
    db_session, member_user, make_user, client, authed_client_factory
) -> None:
    org = await _grant_many(
        db_session, [member_user], ["finance:view", "finance:budget", "finance:record"]
    )
    ledger, period, _, _ = await _make_ledger(db_session, org)
    actor = authed_client_factory(member_user)
    imported = await actor.post(
        f"/finance/ledgers/{ledger.id}/budgets/import",
        data={"period_id": str(period.id), "name": "預算"},
        files={"file": ("預算.xlsx", _colored_budget_workbook())},
    )
    budget_id = imported.json()["budget"]["id"]
    detail = (await actor.get(f"/finance/budgets/{budget_id}")).json()
    path = f"/finance/budgets/{budget_id}/income-records"
    body = {
        "income_item_id": detail["income_items"][0]["id"],
        "amount": 100,
        "entry_date": "2026-08-20",
    }
    assert (await client.post(path, json=body)).status_code == 401
    outsider = await make_user(email="income-outsider@school.edu")
    other_org = await _grant_many(
        db_session, [outsider], ["finance:record", "finance:view", "finance:budget"]
    )
    stranger = authed_client_factory(outsider)
    assert (await stranger.post(path, json=body)).status_code == 403
    other_ledger, other_period, _, _ = await _make_ledger(db_session, other_org)
    other_import = await stranger.post(
        f"/finance/ledgers/{other_ledger.id}/budgets/import",
        data={"period_id": str(other_period.id), "name": "另一組織預算"},
        files={"file": ("預算.xlsx", _colored_budget_workbook())},
    )
    other_budget_id = other_import.json()["budget"]["id"]
    other_detail = (await stranger.get(f"/finance/budgets/{other_budget_id}")).json()
    assert (
        await actor.post(
            path, json={**body, "income_item_id": other_detail["income_items"][0]["id"]}
        )
    ).status_code == 404
    viewer = await make_user(email="income-viewer@school.edu")
    await _grant_on_org(db_session, viewer, org, ["finance:view"])
    assert (await authed_client_factory(viewer).post(path, json=body)).status_code == 403
    assert (
        await actor.post(path, json={**body, "income_item_id": str(uuid.uuid4())})
    ).status_code == 404
    assert (await actor.post(path, json={**body, "entry_date": "2027-01-01"})).status_code == 400
    assert (await actor.post(path, json={**body, "amount": 0})).status_code == 422
    saved = await actor.post(path, json=body)
    assert saved.status_code == 201
    record_id = saved.json()["id"]
    assert (
        await stranger.patch(
            f"{path}/{record_id}", json={"amount": 100, "entry_date": "2026-08-20"}
        )
    ).status_code == 403
    assert (
        await actor.patch(
            f"{path}/{uuid.uuid4()}", json={"amount": 100, "entry_date": "2026-08-20"}
        )
    ).status_code == 404


async def test_existing_budget_income_journals_remain_visible_without_double_counting(
    db_session, member_user, authed_client_factory
) -> None:
    from api.models.finance import JournalEntry, JournalLine, JournalStatus

    org = await _grant_many(db_session, [member_user], ["finance:view", "finance:budget"])
    ledger, period, asset, _ = await _make_ledger(db_session, org)
    actor = authed_client_factory(member_user)
    imported = await actor.post(
        f"/finance/ledgers/{ledger.id}/budgets/import",
        data={"period_id": str(period.id), "name": "預算"},
        files={"file": ("預算.xlsx", _colored_budget_workbook())},
    )
    budget_id = imported.json()["budget"]["id"]
    revenue = await db_session.scalar(
        select(ChartAccount).where(ChartAccount.ledger_id == ledger.id, ChartAccount.code == "4101")
    )
    entry = JournalEntry(
        ledger_id=ledger.id,
        period_id=period.id,
        entry_date=date(2026, 8, 20),
        description="收入｜活動｜報名費",
        status=JournalStatus.POSTED,
        source_type="manual_entry",
        source_event="income",
        created_by_id=member_user.id,
        note="不應公開的備註",
    )
    db_session.add(entry)
    await db_session.flush()
    db_session.add_all(
        [
            JournalLine(entry_id=entry.id, account_id=asset.id, debit=200, credit=0),
            JournalLine(entry_id=entry.id, account_id=revenue.id, debit=0, credit=200),
        ]
    )
    await db_session.flush()
    detail = (await actor.get(f"/finance/budgets/{budget_id}")).json()
    assert detail["income_records"][0]["is_legacy"] is True
    assert detail["income_records"][0]["amount"] == 200
    public = (await actor.get(f"/finance/public/budgets/{budget_id}")).json()
    assert public["income_records"][0]["amount"] == 200
    assert "note" not in public["income_records"][0]
    assert "is_legacy" not in public["income_records"][0]
    assert (
        public["income_records"][0]["income_item_id"]
        == detail["income_records"][0]["income_item_id"]
    )
    assert (await actor.get(f"/finance/public/budgets/{budget_id}/totals")).json()[
        "budget_income_total"
    ] == 200
