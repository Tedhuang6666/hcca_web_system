"""預算申請、編列、報支與公開查詢。"""

from __future__ import annotations

import asyncio
import re
import uuid
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal
from itertools import islice

from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.models.finance import (
    BudgetSubmissionKind,
    BudgetSubmissionStatus,
    FinanceBudget,
    FinanceBudgetAllocation,
    FinanceBudgetAllocationEvidence,
    FinanceBudgetAllocationRevision,
    FinanceBudgetExpense,
    FinanceBudgetExpenseEvidence,
    FinanceBudgetExpenseItem,
    FinanceBudgetIncomeItem,
    FinanceBudgetNode,
    FinanceBudgetSubmission,
    FiscalPeriod,
)
from api.models.org import Org
from api.models.user import User
from api.schemas.finance import (
    BudgetAllocationCreate,
    BudgetAllocationEvidenceCreate,
    BudgetAllocationUpdate,
    BudgetCreate,
    BudgetIncomeItemUpdate,
    BudgetNodeCreate,
    BudgetReview,
    BudgetSubmissionCreate,
    BudgetSubmissionUpdate,
    FinanceBudgetExpenseCreate,
    FinanceBudgetExpenseUpdate,
)
from api.services.finance_budget_plan import ApprovedBudgetPlan
from api.services.finance_core import (
    _claim_item_total,
    create_budget,
    get_budget,
    get_ledger,
    validate_evidence_key,
)
from api.services.finance_income import income_records


def _import_text(value: object) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _import_decimal(value: object) -> Decimal | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        parsed = Decimal(str(value).replace(",", "").strip())
    except (ValueError, ArithmeticError):
        return None
    return parsed if parsed.is_finite() and parsed > 0 else None


def _import_amount(value: object) -> int | None:
    parsed = _import_decimal(value)
    if parsed is None:
        return None
    return int(parsed.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _import_quantity(value: object) -> tuple[Decimal, str]:
    text = _import_text(value)
    if not text:
        return Decimal("1"), "項"
    match = re.match(r"^([0-9]+(?:\.[0-9]+)?)\s*(.*)$", text)
    if not match:
        return Decimal("1"), text[:32] or "項"
    quantity = Decimal(match.group(1))
    return quantity, match.group(2).strip()[:32] or "項"


def _parse_budget_workbook(
    file_bytes: bytes, *, full_snapshot: bool = True
) -> tuple[list[dict], list[dict], list[str]]:
    from io import BytesIO
    from zipfile import BadZipFile, ZipFile

    from defusedxml import ElementTree
    from defusedxml.common import DefusedXmlException
    from openpyxl import load_workbook

    try:
        with ZipFile(BytesIO(file_bytes)) as archive:
            entries = archive.infolist()
            if (
                len(entries) > 500
                or any(entry.file_size > 10_000_000 for entry in entries)
                or sum(entry.file_size for entry in entries) > 20_000_000
            ):
                raise ValueError("預算檔解壓後過大")
    except BadZipFile as exc:
        raise ValueError("無法讀取 xlsx 預算檔，請確認檔案未損壞") from exc

    try:
        workbook = load_workbook(BytesIO(file_bytes), data_only=True, read_only=True)
    except Exception as exc:
        raise ValueError("無法讀取 xlsx 預算檔，請確認檔案未損壞") from exc

    loaded_theme = workbook.loaded_theme
    try:
        sheet_names = ("更新後總預算", "預算總表", "總預算") if full_snapshot else ("本次新增",)
        sheet = next(
            (workbook[name] for name in sheet_names if name in workbook.sheetnames), workbook.active
        )
        if (sheet.max_row or 0) > 5000 or (sheet.max_column or 0) > 50:
            raise ValueError("預算檔列數或欄數過多")
        rows = list(
            islice(
                sheet.iter_rows(max_col=min(sheet.max_column or 50, 50), values_only=False),
                5001,
            )
        )
        if len(rows) > 5000:
            raise ValueError("預算檔列數或欄數過多")
    finally:
        workbook.close()

    theme_colors: list[str | None] = []
    if loaded_theme:
        try:
            theme = ElementTree.fromstring(loaded_theme)
            color_scheme = theme.find(
                ".//{http://schemas.openxmlformats.org/drawingml/2006/main}clrScheme"
            )
            if color_scheme is not None:
                for color in color_scheme:
                    definition = next(iter(color), None)
                    theme_colors.append(
                        (definition.attrib.get("val") or definition.attrib.get("lastClr"))
                        if definition is not None
                        else None
                    )
        except (ElementTree.ParseError, DefusedXmlException):
            theme_colors = []

    def is_green_fill(cell: object) -> bool:
        fill = getattr(cell, "fill", None)
        if fill is None or fill.fill_type != "solid":
            return False
        color = fill.fgColor
        rgb = None
        if color.type == "rgb" and color.rgb:
            rgb = color.rgb[-6:]
        elif color.type == "indexed" and color.indexed is not None:
            from openpyxl.styles.colors import COLOR_INDEX

            if 0 <= color.indexed < len(COLOR_INDEX):
                rgb = COLOR_INDEX[color.indexed][-6:]
        elif (
            color.type == "theme"
            and color.theme is not None
            and 0 <= color.theme < len(theme_colors)
        ):
            rgb = theme_colors[color.theme]
        if not rgb or len(rgb) != 6:
            return False
        try:
            red, green, blue = (int(rgb[index : index + 2], 16) for index in (0, 2, 4))
        except ValueError:
            return False
        tint = color.tint or 0
        if tint:
            channels = [red, green, blue]
            for index, channel in enumerate(channels):
                normalized = channel / 255
                channels[index] = round(
                    255 * (normalized * (1 + tint) if tint < 0 else normalized * (1 - tint) + tint)
                )
            red, green, blue = channels
        return green >= 70 and green - red >= 12 and green - blue >= 8

    header_index = None
    columns: dict[str, int] = {}
    for index, row in enumerate(rows[:30]):
        normalized = {
            _import_text(cell.value).replace(" ", ""): column for column, cell in enumerate(row)
        }
        if "項目" in normalized and "細項" in normalized:
            header_index = index
            columns = normalized
            break
    if header_index is None:
        raise ValueError("找不到預算表欄位；至少需要「項目」與「細項」欄")

    category_column = columns["項目"]
    detail_column = columns["細項"]
    quantity_column = columns.get("數量", 3)
    unit_price_column = columns.get("單價", 4)
    amount_column = columns.get("總額(含稅)", columns.get("總額", 5))
    note_column = columns.get("備註", 7)
    imported: list[dict] = []
    imported_income: list[dict] = []
    skipped: list[str] = []
    current_category = ""
    # Signed workbooks use positive income and negative expenses. Older templates
    # store all amounts as positive and distinguish income with the amount's fill.
    signed_amounts = any(
        isinstance(row[amount_column].value, (int, float)) and row[amount_column].value < 0
        for row in rows[header_index + 1 :]
        if amount_column < len(row)
    )
    for row_number, row in enumerate(rows[header_index + 1 :], header_index + 2):
        category_cell = row[category_column] if category_column < len(row) else None
        detail_cell = row[detail_column] if detail_column < len(row) else None
        category = _import_text(category_cell.value if category_cell else None)
        detail = _import_text(detail_cell.value if detail_cell else None)
        if category:
            current_category = category
        if not detail:
            continue
        category = category or current_category or "未分類"
        quantity, unit = _import_quantity(
            row[quantity_column].value if quantity_column < len(row) else None
        )
        raw_price = row[unit_price_column].value if unit_price_column < len(row) else None
        unit_price = _import_amount(
            abs(raw_price) if isinstance(raw_price, (int, float)) else raw_price
        )
        amount_cell = row[amount_column] if amount_column < len(row) else None
        raw_amount = amount_cell.value if amount_cell else None
        amount = _import_amount(
            abs(raw_amount) if isinstance(raw_amount, (int, float)) else raw_amount
        )
        if amount is None and unit_price is not None:
            amount = int((quantity * unit_price).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        if amount is None:
            skipped.append(f"第 {row_number} 列「{detail}」沒有可用總額")
            continue
        note = _import_text(row[note_column].value if note_column < len(row) else None)
        if isinstance(raw_amount, (int, float)) and abs(raw_amount) != amount:
            note = "；".join(
                filter(None, [note, f"原檔總額 {abs(raw_amount)} 元，按整數元四捨五入"])
            )
        if isinstance(raw_price, (int, float)) and abs(raw_price) != unit_price:
            note = "；".join(filter(None, [note, f"原檔單價 {abs(raw_price)} 元"]))
            unit_price = None
        # Orange marks newly added details; the amount's green/red fill is a separate dimension.
        is_new = any(
            cell is not None
            and getattr(cell, "fill", None) is not None
            and cell.fill.fill_type == "solid"
            and cell.fill.fgColor.type == "rgb"
            and cell.fill.fgColor.rgb[-6:].upper() in {"FCE5CD", "F9CB9C", "F4B183"}
            for cell in (category_cell, detail_cell)
        )
        sign_value = raw_amount if isinstance(raw_amount, (int, float)) else raw_price
        is_income = (
            sign_value > 0
            if signed_amounts and isinstance(sign_value, (int, float))
            else is_green_fill(amount_cell)
        )
        if is_income:
            imported_income.append(
                {
                    "category": category[:160],
                    "name": detail[:160],
                    "amount": amount,
                    "is_new": is_new,
                    "note": note or None,
                    "source_row_number": row_number,
                    "quantity": quantity,
                    "unit": unit,
                    "unit_price": unit_price,
                }
            )
            continue
        if unit_price is not None:
            calculated = int((quantity * unit_price).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
            if calculated != amount:
                note = "；".join(filter(None, [note, "單價與總額不一致，保留試算表總額"]))
                unit_price = None
        imported.append(
            {
                "category": category[:160],
                "detail": detail[:160],
                "quantity": quantity,
                "unit": unit,
                "unit_price": unit_price,
                "amount": amount,
                "is_new": is_new,
                "note": note or None,
                "row_number": row_number,
            }
        )
    if not imported and not imported_income:
        raise ValueError("預算表沒有可匯入的明細")
    return imported, imported_income, skipped


async def import_budget_from_xlsx(
    db: AsyncSession,
    ledger_id: uuid.UUID,
    period_id: uuid.UUID,
    name: str,
    title: str | None,
    file_bytes: bytes,
    user_id: uuid.UUID,
    council_approved_on: date | None,
    proposing_org_id: uuid.UUID | None = None,
    budget_id: uuid.UUID | None = None,
    replace_submission_id: uuid.UUID | None = None,
    full_snapshot: bool = True,
) -> tuple[FinanceBudget, FinanceBudgetSubmission, int, int, int, list[str]]:
    rows, income_rows, skipped = await asyncio.to_thread(
        _parse_budget_workbook, file_bytes, full_snapshot=full_snapshot
    )
    ledger = await get_ledger(db, ledger_id)
    period = await db.get(FiscalPeriod, period_id)
    if not period or period.ledger_id != ledger.id:
        raise HTTPException(400, "會計期間不屬於此帳本")
    if period.is_closed:
        raise HTTPException(400, "會計期間已關閉，無法更新預算")
    org_id = proposing_org_id or ledger.org_id
    if not await db.get(Org, org_id):
        raise HTTPException(400, "提出部門不存在")

    if replace_submission_id and not budget_id:
        raise HTTPException(400, "重新匯入時必須指定共同預算")
    if not budget_id:
        budget_id = await db.scalar(
            select(FinanceBudget.id).where(
                FinanceBudget.ledger_id == ledger_id, FinanceBudget.period_id == period_id
            )
        )
    if budget_id:
        budget = await get_budget(db, budget_id)
        if budget.ledger_id != ledger_id or budget.period_id != period_id:
            raise HTTPException(400, "指定的共同預算不屬於此帳本或會計期間")
        if replace_submission_id:
            submission = await _editable_submission(db, replace_submission_id)
            if submission.budget_id != budget.id:
                raise HTTPException(400, "要覆寫的草案不屬於此共同預算")
            allocation_ids = select(FinanceBudgetAllocation.id).where(
                FinanceBudgetAllocation.submission_id == submission.id
            )
            await db.execute(
                delete(FinanceBudgetAllocationEvidence).where(
                    FinanceBudgetAllocationEvidence.allocation_id.in_(allocation_ids)
                )
            )
            await db.execute(
                delete(FinanceBudgetAllocation).where(
                    FinanceBudgetAllocation.submission_id == submission.id
                )
            )
            await db.execute(
                delete(FinanceBudgetIncomeItem).where(
                    FinanceBudgetIncomeItem.submission_id == submission.id
                )
            )
        else:
            submission = await create_budget_submission(
                db,
                budget,
                BudgetSubmissionCreate(
                    kind="supplemental",
                    title=(title or f"{budget.name}（追加匯入）")[:160],
                    note="由 xlsx 預算表匯入",
                ),
                user_id,
            )
    else:
        budget = await create_budget(db, ledger_id, BudgetCreate(period_id=period_id, name=name))
        submission = await create_budget_submission(
            db,
            budget,
            BudgetSubmissionCreate(
                kind="initial",
                title=(title or f"{name}（匯入）")[:160],
                note="由 xlsx 預算表匯入",
            ),
            user_id,
        )

    categories: dict[str, FinanceBudgetNode] = {}
    for sort_order, row in enumerate(rows):
        category = categories.get(row["category"])
        if category is None:
            category = await _get_or_create_import_node(
                db, budget.id, submission.id, row["category"], None, sort_order
            )
            categories[row["category"]] = category
        detail = await _get_or_create_import_node(
            db, budget.id, submission.id, row["detail"], category.id, sort_order
        )
        allocation = await create_budget_allocation(
            db,
            submission.id,
            BudgetAllocationCreate(
                node_id=detail.id,
                amount=row["amount"],
                quantity=row["quantity"],
                unit=row["unit"],
                unit_price=row["unit_price"],
                proposing_org_id=org_id,
                note=row["note"],
            ),
            user_id,
        )
        allocation.is_new = row["is_new"]
    db.add_all(FinanceBudgetIncomeItem(submission_id=submission.id, **row) for row in income_rows)
    await _refresh_budget_node_activity(db, budget.id)
    budget.is_public = True
    submission.status = BudgetSubmissionStatus.APPROVED
    submission.review_note = "依已核定預算表直接匯入公開，未在系統內重複審核。"
    submission.council_approved_on = council_approved_on
    submission.is_full_snapshot = full_snapshot
    submission.created_at = datetime.now(UTC)
    return budget, submission, len(categories), len(rows), len(income_rows), skipped


async def create_budget_submission(
    db: AsyncSession, budget: FinanceBudget, body: BudgetSubmissionCreate, user_id: uuid.UUID
) -> FinanceBudgetSubmission:
    if body.kind.value == "initial":
        existing = await db.scalar(
            select(FinanceBudgetSubmission.id).where(
                FinanceBudgetSubmission.budget_id == budget.id,
                FinanceBudgetSubmission.kind == body.kind,
            )
        )
        if existing:
            raise HTTPException(409, "共同預算只能建立一份初始預算案")
    submission = FinanceBudgetSubmission(
        budget_id=budget.id, created_by_id=user_id, **body.model_dump()
    )
    db.add(submission)
    await db.flush()
    return submission


async def _editable_submission(
    db: AsyncSession, submission_id: uuid.UUID
) -> FinanceBudgetSubmission:
    submission = await db.get(FinanceBudgetSubmission, submission_id)
    if not submission:
        raise HTTPException(404, "預算案不存在")
    if submission.status not in (BudgetSubmissionStatus.DRAFT, BudgetSubmissionStatus.RETURNED):
        raise HTTPException(400, "只有草案或退回的預算案可以編輯")
    return submission


async def update_budget_submission(
    db: AsyncSession, submission_id: uuid.UUID, body: BudgetSubmissionUpdate
) -> FinanceBudgetSubmission:
    submission = await _editable_submission(db, submission_id)
    values = body.model_dump(exclude_unset=True)
    if not values:
        raise HTTPException(422, "請至少修改預算案名稱或備註")
    if "title" in values:
        title = (values["title"] or "").strip()
        if not title:
            raise HTTPException(422, "預算案名稱不可空白")
        values["title"] = title
    for field, value in values.items():
        setattr(submission, field, value)
    await db.flush()
    return submission


async def delete_budget_submission(db: AsyncSession, submission_id: uuid.UUID) -> None:
    submission = await _editable_submission(db, submission_id)
    budget_id = submission.budget_id
    await db.delete(submission)
    await db.flush()
    await _refresh_budget_node_activity(db, budget_id)


async def create_budget_node(
    db: AsyncSession, submission_id: uuid.UUID, body: BudgetNodeCreate
) -> FinanceBudgetNode:
    submission = await _editable_submission(db, submission_id)
    budget = await get_budget(db, submission.budget_id)
    if body.parent_id:
        parent = await db.get(FinanceBudgetNode, body.parent_id)
        if not parent or parent.budget_id != budget.id:
            raise HTTPException(400, "上層預算條目不屬於此預算")
    node = FinanceBudgetNode(budget_id=budget.id, **body.model_dump())
    db.add(node)
    await db.flush()
    return node


async def _get_or_create_import_node(
    db: AsyncSession,
    budget_id: uuid.UUID,
    submission_id: uuid.UUID,
    name: str,
    parent_id: uuid.UUID | None,
    sort_order: int,
) -> FinanceBudgetNode:
    parent_clause = (
        FinanceBudgetNode.parent_id.is_(None)
        if parent_id is None
        else FinanceBudgetNode.parent_id == parent_id
    )
    existing = await db.scalar(
        select(FinanceBudgetNode).where(
            FinanceBudgetNode.budget_id == budget_id,
            parent_clause,
            FinanceBudgetNode.name == name,
        )
    )
    if existing:
        existing.is_active = True
        existing.sort_order = min(existing.sort_order, sort_order)
        return existing
    return await create_budget_node(
        db,
        submission_id,
        BudgetNodeCreate(parent_id=parent_id, name=name, sort_order=sort_order),
    )


async def _refresh_budget_node_activity(db: AsyncSession, budget_id: uuid.UUID) -> None:
    nodes = list(
        (
            await db.execute(
                select(FinanceBudgetNode).where(FinanceBudgetNode.budget_id == budget_id)
            )
        ).scalars()
    )
    node_by_id = {node.id: node for node in nodes}
    active_ids = set(
        (
            await db.execute(
                select(FinanceBudgetAllocation.node_id)
                .join(FinanceBudgetSubmission)
                .where(FinanceBudgetSubmission.budget_id == budget_id)
            )
        ).scalars()
    )
    for node_id in list(active_ids):
        current = node_by_id.get(node_id)
        while current and current.parent_id:
            active_ids.add(current.parent_id)
            current = node_by_id.get(current.parent_id)
    for node in nodes:
        node.is_active = node.id in active_ids
    await db.flush()


async def create_budget_allocation(
    db: AsyncSession,
    submission_id: uuid.UUID,
    body: BudgetAllocationCreate,
    user_id: uuid.UUID,
) -> FinanceBudgetAllocation:
    submission = await _editable_submission(db, submission_id)
    node = await db.get(FinanceBudgetNode, body.node_id)
    if not node or node.budget_id != submission.budget_id:
        raise HTTPException(400, "預算條目不屬於此預算案")
    child = await db.scalar(
        select(FinanceBudgetNode.id).where(FinanceBudgetNode.parent_id == node.id).limit(1)
    )
    if child:
        raise HTTPException(400, "只有最末層預算條目可以配置金額")
    allocation = FinanceBudgetAllocation(
        submission_id=submission.id, proposed_by_id=user_id, **body.model_dump()
    )
    db.add(allocation)
    await db.flush()
    return allocation


async def update_budget_draft_allocation(
    db: AsyncSession,
    submission_id: uuid.UUID,
    allocation_id: uuid.UUID,
    body: BudgetAllocationCreate,
) -> FinanceBudgetAllocation:
    submission = await _editable_submission(db, submission_id)
    allocation = await db.get(FinanceBudgetAllocation, allocation_id)
    if not allocation or allocation.submission_id != submission.id:
        raise HTTPException(404, "預算配置不存在")
    node = await db.get(FinanceBudgetNode, body.node_id)
    if not node or node.budget_id != submission.budget_id:
        raise HTTPException(400, "預算條目不屬於此預算案")
    child = await db.scalar(
        select(FinanceBudgetNode.id).where(FinanceBudgetNode.parent_id == node.id).limit(1)
    )
    if child:
        raise HTTPException(400, "只有最末層預算條目可以配置金額")
    allocation.node_id = body.node_id
    assert body.amount is not None
    allocation.amount = body.amount
    allocation.quantity = body.quantity
    allocation.unit = body.unit
    allocation.unit_price = body.unit_price
    allocation.proposing_org_id = body.proposing_org_id
    allocation.note = body.note
    await db.flush()
    return allocation


async def delete_budget_draft_allocation(
    db: AsyncSession, submission_id: uuid.UUID, allocation_id: uuid.UUID
) -> None:
    submission = await _editable_submission(db, submission_id)
    allocation = await db.get(FinanceBudgetAllocation, allocation_id)
    if not allocation or allocation.submission_id != submission.id:
        raise HTTPException(404, "預算配置不存在")
    budget_id = submission.budget_id
    await db.delete(allocation)
    await db.flush()
    await _refresh_budget_node_activity(db, budget_id)


async def submit_budget_submission(
    db: AsyncSession, submission_id: uuid.UUID
) -> FinanceBudgetSubmission:
    submission = await _editable_submission(db, submission_id)
    count = await db.scalar(
        select(func.count())
        .select_from(FinanceBudgetAllocation)
        .where(FinanceBudgetAllocation.submission_id == submission.id)
    )
    income_count = await db.scalar(
        select(func.count())
        .select_from(FinanceBudgetIncomeItem)
        .where(FinanceBudgetIncomeItem.submission_id == submission.id)
    )
    if not count and not income_count:
        raise HTTPException(400, "預算案至少需要一筆收入或支出明細")
    submission.status = BudgetSubmissionStatus.SUBMITTED
    submission.submitted_at = datetime.now(UTC)
    await db.flush()
    return submission


async def review_budget_submission(
    db: AsyncSession, submission_id: uuid.UUID, body: BudgetReview, reviewer_id: uuid.UUID
) -> FinanceBudgetSubmission:
    submission = await db.get(FinanceBudgetSubmission, submission_id)
    if not submission:
        raise HTTPException(404, "預算案不存在")
    if submission.status != BudgetSubmissionStatus.SUBMITTED:
        raise HTTPException(400, "只有待審預算案可以審核")
    if submission.created_by_id == reviewer_id:
        raise HTTPException(403, "不能覆核自己建立的預算案")
    submission.status = body.status
    submission.review_note = body.note
    submission.reviewed_by_id = reviewer_id
    submission.reviewed_at = datetime.now(UTC)
    submission.council_approved_on = body.council_approved_on
    if body.status in {BudgetSubmissionStatus.APPROVED, BudgetSubmissionStatus.REJECTED}:
        submission.is_council_review_public = False
    await db.flush()
    return submission


async def update_budget_allocation(
    db: AsyncSession,
    allocation_id: uuid.UUID,
    body: BudgetAllocationUpdate,
    user_id: uuid.UUID,
) -> FinanceBudgetAllocation:
    allocation = await db.get(FinanceBudgetAllocation, allocation_id)
    if not allocation:
        raise HTTPException(404, "預算配置不存在")
    submission = await db.get(FinanceBudgetSubmission, allocation.submission_id)
    if not submission or submission.status != BudgetSubmissionStatus.APPROVED:
        raise HTTPException(400, "只有已核准預算可以直接修正")
    budget = await get_budget(db, submission.budget_id)
    node_id = body.node_id or allocation.node_id
    node = await db.get(FinanceBudgetNode, node_id)
    if not node or node.budget_id != budget.id:
        raise HTTPException(400, "預算條目不屬於此預算案")
    child = await db.scalar(
        select(FinanceBudgetNode.id).where(FinanceBudgetNode.parent_id == node.id).limit(1)
    )
    if child:
        raise HTTPException(400, "只有最末層預算條目可以配置金額")

    proposing_org_id = body.proposing_org_id or allocation.proposing_org_id
    if not await db.get(Org, proposing_org_id):
        raise HTTPException(400, "提出部門不存在")

    changed_fields = body.model_dump(exclude_unset=True, exclude={"reason"})
    if "proposing_org_id" in changed_fields and changed_fields["proposing_org_id"] is None:
        raise HTTPException(422, "請選擇提出部門")
    quantity_details_changed = bool({"quantity", "unit", "unit_price"} & changed_fields.keys())
    if quantity_details_changed:
        quantity = changed_fields.get("quantity", allocation.quantity)
        unit = (changed_fields.get("unit", allocation.unit) or "").strip()
        unit_price = changed_fields.get("unit_price", allocation.unit_price)
        if quantity is None or not unit:
            raise HTTPException(422, "填寫數量時，必須同時填寫單位")
        if unit_price is not None:
            calculated = int(
                (Decimal(quantity) * unit_price).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
            )
            if body.amount is not None and body.amount != calculated:
                raise HTTPException(422, "預算總額必須等於數量乘以單價")
            changed_fields["amount"] = calculated
    if not changed_fields:
        raise HTTPException(422, "請至少修改一個預算欄位")

    previous_details = {
        "node_id": str(allocation.node_id),
        "quantity": float(allocation.quantity) if allocation.quantity is not None else None,
        "unit": allocation.unit,
        "unit_price": allocation.unit_price,
        "amount": allocation.amount,
        "note": allocation.note,
        "proposing_org_id": str(allocation.proposing_org_id),
    }
    next_details = {**previous_details}
    for field, value in changed_fields.items():
        setattr(allocation, field, value)
        next_details[field] = (
            str(value)
            if isinstance(value, uuid.UUID)
            else float(value)
            if isinstance(value, Decimal)
            else value
        )
    next_details["node_id"] = str(next_details["node_id"])
    db.add(
        FinanceBudgetAllocationRevision(
            allocation_id=allocation.id,
            previous_amount=previous_details["amount"],
            next_amount=next_details["amount"],
            reason=body.reason,
            changed_by_id=user_id,
            previous_details=previous_details,
            next_details=next_details,
        )
    )
    await db.flush()
    return allocation


async def add_budget_allocation_evidence(
    db: AsyncSession,
    allocation_id: uuid.UUID,
    body: BudgetAllocationEvidenceCreate,
    user_id: uuid.UUID,
) -> FinanceBudgetAllocationEvidence:
    allocation = await db.get(FinanceBudgetAllocation, allocation_id)
    if not allocation:
        raise HTTPException(404, "預算明細不存在")
    submission = await db.get(FinanceBudgetSubmission, allocation.submission_id)
    if not submission:
        raise HTTPException(404, "預算案不存在")
    budget = await get_budget(db, submission.budget_id)
    validate_evidence_key(body.storage_key, budget.ledger_id)
    evidence = FinanceBudgetAllocationEvidence(
        allocation_id=allocation.id,
        uploaded_by_id=user_id,
        **body.model_dump(),
    )
    db.add(evidence)
    await db.flush()
    return evidence


async def _budget_expense_details(db: AsyncSession, budget_id: uuid.UUID) -> list[dict]:
    rows = (
        await db.execute(
            select(FinanceBudgetExpense, FinanceBudgetAllocation, FinanceBudgetNode, Org, User)
            .join(
                FinanceBudgetAllocation,
                FinanceBudgetAllocation.id == FinanceBudgetExpense.allocation_id,
            )
            .join(FinanceBudgetNode, FinanceBudgetNode.id == FinanceBudgetAllocation.node_id)
            .join(
                Org,
                Org.id
                == func.coalesce(
                    FinanceBudgetExpense.department_org_id,
                    FinanceBudgetAllocation.proposing_org_id,
                ),
            )
            .outerjoin(User, User.id == FinanceBudgetExpense.recorded_by_id)
            .where(FinanceBudgetExpense.budget_id == budget_id)
            .order_by(
                FinanceBudgetExpense.entry_date.desc(), FinanceBudgetExpense.created_at.desc()
            )
        )
    ).all()
    expense_ids = [expense.id for expense, _, _, _, _ in rows]
    item_rows = (
        list(
            (
                await db.execute(
                    select(FinanceBudgetExpenseItem)
                    .where(FinanceBudgetExpenseItem.expense_id.in_(expense_ids))
                    .order_by(
                        FinanceBudgetExpenseItem.sort_order,
                        FinanceBudgetExpenseItem.created_at,
                    )
                )
            ).scalars()
        )
        if expense_ids
        else []
    )
    evidence_rows = (
        list(
            (
                await db.execute(
                    select(FinanceBudgetExpenseEvidence)
                    .where(FinanceBudgetExpenseEvidence.expense_id.in_(expense_ids))
                    .order_by(FinanceBudgetExpenseEvidence.created_at)
                )
            ).scalars()
        )
        if expense_ids
        else []
    )
    items_by_expense: dict[uuid.UUID, list[FinanceBudgetExpenseItem]] = {}
    for item in item_rows:
        items_by_expense.setdefault(item.expense_id, []).append(item)
    evidence_by_expense: dict[uuid.UUID, list[FinanceBudgetExpenseEvidence]] = {}
    for evidence in evidence_rows:
        evidence_by_expense.setdefault(evidence.expense_id, []).append(evidence)

    return [
        {
            "id": expense.id,
            "budget_id": expense.budget_id,
            "allocation_id": allocation.id,
            "department_org_id": expense.department_org_id,
            "department_name": department.name,
            "allocation_node_id": node.id,
            "allocation_name": node.name,
            "entry_date": expense.entry_date,
            "operator_name": operator.display_name if operator else "未知操作人",
            "purpose": expense.purpose,
            "advanced_by_name": expense.advanced_by_name,
            "total_amount": expense.total_amount,
            "note": expense.note,
            "items": [
                {
                    "id": item.id,
                    "name": item.name,
                    "unit_price": item.unit_price,
                    "tax_rate": item.tax_rate,
                    "quantity": item.quantity,
                    "unit": item.unit,
                    "amount": _claim_item_total(item.unit_price, item.tax_rate, item.quantity),
                }
                for item in items_by_expense.get(expense.id, [])
            ],
            "evidence": [
                {
                    "id": evidence.id,
                    "storage_key": evidence.storage_key,
                    "filename": evidence.filename,
                    "content_type": evidence.content_type,
                    "file_size": evidence.file_size,
                    "uploaded_at": evidence.created_at,
                    "url": (
                        f"/finance/budgets/{budget_id}/expenses/{expense.id}/evidence/{evidence.id}"
                    ),
                }
                for evidence in evidence_by_expense.get(expense.id, [])
            ],
            "created_at": expense.created_at,
        }
        for expense, allocation, node, department, operator in rows
    ]


def _budget_expense_total(body: FinanceBudgetExpenseCreate | FinanceBudgetExpenseUpdate) -> int:
    if body.items:
        return sum(
            _claim_item_total(item.unit_price, item.tax_rate, item.quantity) for item in body.items
        )
    return body.total_amount or 0


async def _lock_budget_for_expense(db: AsyncSession, budget_id: uuid.UUID) -> FinanceBudget:
    budget = await db.scalar(
        select(FinanceBudget)
        .where(FinanceBudget.id == budget_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if budget is None:
        raise HTTPException(404, "預算案不存在")
    return budget


async def _budget_node_used_amount(
    db: AsyncSession,
    budget: FinanceBudget,
    node_id: uuid.UUID,
    *,
    exclude_expense_id: uuid.UUID | None = None,
) -> int:
    direct_expenses = (
        select(func.coalesce(func.sum(FinanceBudgetExpense.total_amount), 0))
        .join(
            FinanceBudgetAllocation,
            FinanceBudgetAllocation.id == FinanceBudgetExpense.allocation_id,
        )
        .join(
            FinanceBudgetSubmission,
            FinanceBudgetSubmission.id == FinanceBudgetAllocation.submission_id,
        )
        .where(
            FinanceBudgetExpense.budget_id == budget.id,
            FinanceBudgetAllocation.node_id == node_id,
            FinanceBudgetSubmission.status == BudgetSubmissionStatus.APPROVED,
        )
    )
    if exclude_expense_id is not None:
        direct_expenses = direct_expenses.where(FinanceBudgetExpense.id != exclude_expense_id)
    direct_amount = await db.scalar(direct_expenses)
    return int(direct_amount or 0)


async def _assert_budget_expense_within_allocation(
    db: AsyncSession,
    budget: FinanceBudget,
    plan: ApprovedBudgetPlan,
    allocation: FinanceBudgetAllocation,
    amount: int,
    *,
    exclude_expense_id: uuid.UUID | None = None,
    existing_node_id: uuid.UUID | None = None,
    existing_amount: int = 0,
    existing_was_counted: bool = False,
) -> None:
    allocated_amount = await db.scalar(
        select(func.coalesce(func.sum(FinanceBudgetAllocation.amount), 0)).where(
            FinanceBudgetAllocation.node_id == allocation.node_id,
            FinanceBudgetAllocation.submission_id.in_(plan.submission_ids),
        )
    )
    used_without_expense = await _budget_node_used_amount(
        db, budget, allocation.node_id, exclude_expense_id=exclude_expense_id
    )
    used_after = used_without_expense + amount
    used_before = used_without_expense
    if existing_was_counted and existing_node_id == allocation.node_id:
        used_before += existing_amount

    if used_after > int(allocated_amount or 0) and used_after > used_before:
        raise HTTPException(
            409,
            "支出將超出此預算條目的核准額度："
            f"核准 NT${int(allocated_amount or 0):,}，登錄後 NT${used_after:,}",
        )


async def create_budget_expense(
    db: AsyncSession,
    budget_id: uuid.UUID,
    body: FinanceBudgetExpenseCreate,
    user_id: uuid.UUID,
) -> FinanceBudgetExpense:
    budget = await _lock_budget_for_expense(db, budget_id)
    period = await db.get(FiscalPeriod, budget.period_id)
    if not period or not period.starts_on <= body.entry_date <= period.ends_on:
        raise HTTPException(400, "支出日期不在此預算的會計期間內")

    approved_initial = await db.scalar(
        select(FinanceBudgetSubmission.id).where(
            FinanceBudgetSubmission.budget_id == budget.id,
            FinanceBudgetSubmission.kind == BudgetSubmissionKind.INITIAL,
            FinanceBudgetSubmission.status == BudgetSubmissionStatus.APPROVED,
        )
    )
    if not approved_initial:
        raise HTTPException(400, "請選擇已有核准初始預算的預算案")
    allocation = await db.scalar(
        select(FinanceBudgetAllocation)
        .join(FinanceBudgetSubmission)
        .where(
            FinanceBudgetAllocation.id == body.allocation_id,
            FinanceBudgetSubmission.budget_id == budget.id,
            FinanceBudgetSubmission.status == BudgetSubmissionStatus.APPROVED,
        )
    )
    if not allocation:
        raise HTTPException(400, "支出必須對應此預算中已核准的明細")
    plan = await ApprovedBudgetPlan.load(db, budget.id)
    if not plan.permits_expense(allocation):
        raise HTTPException(400, "新增支出只能選擇目前核定總表的明細")
    total_amount = _budget_expense_total(body)
    await _assert_budget_expense_within_allocation(db, budget, plan, allocation, total_amount)

    department_org_id = body.department_org_id or allocation.proposing_org_id
    if not await db.get(Org, department_org_id):
        raise HTTPException(400, "提出部門不存在")

    for evidence in body.evidence:
        validate_evidence_key(evidence.storage_key, budget.ledger_id)

    expense = FinanceBudgetExpense(
        budget_id=budget.id,
        allocation_id=allocation.id,
        department_org_id=department_org_id,
        entry_date=body.entry_date,
        purpose=body.purpose,
        advanced_by_name=body.advanced_by_name,
        total_amount=total_amount,
        note=body.note,
        recorded_by_id=user_id,
    )
    db.add(expense)
    await db.flush()
    db.add_all(
        [
            FinanceBudgetExpenseItem(
                expense_id=expense.id,
                sort_order=index,
                name=item.name,
                unit_price=item.unit_price,
                tax_rate=item.tax_rate,
                quantity=item.quantity,
                unit=item.unit,
            )
            for index, item in enumerate(body.items)
        ]
    )
    db.add_all(
        [
            FinanceBudgetExpenseEvidence(
                expense_id=expense.id,
                uploaded_by_id=user_id,
                **evidence.model_dump(),
            )
            for evidence in body.evidence
        ]
    )
    await db.flush()
    return expense


async def update_budget_expense(
    db: AsyncSession,
    budget_id: uuid.UUID,
    expense_id: uuid.UUID,
    body: FinanceBudgetExpenseUpdate,
    user_id: uuid.UUID,
) -> FinanceBudgetExpense:
    budget = await _lock_budget_for_expense(db, budget_id)
    expense = await db.scalar(
        select(FinanceBudgetExpense)
        .where(FinanceBudgetExpense.id == expense_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if not expense or expense.budget_id != budget.id:
        raise HTTPException(404, "預算支出不存在")

    period = await db.get(FiscalPeriod, budget.period_id)
    if not period or not period.starts_on <= body.entry_date <= period.ends_on:
        raise HTTPException(400, "支出日期不在此預算的會計期間內")

    allocation = await db.scalar(
        select(FinanceBudgetAllocation)
        .join(FinanceBudgetSubmission)
        .where(
            FinanceBudgetAllocation.id == body.allocation_id,
            FinanceBudgetSubmission.budget_id == budget.id,
            FinanceBudgetSubmission.status == BudgetSubmissionStatus.APPROVED,
        )
    )
    if not allocation:
        raise HTTPException(400, "支出必須對應此預算中已核准的明細")
    plan = await ApprovedBudgetPlan.load(db, budget.id)
    if not plan.permits_expense(allocation, original_allocation_id=expense.allocation_id):
        raise HTTPException(400, "只能選擇目前核定明細或此支出原本的歷史明細")

    existing_node_id = await db.scalar(
        select(FinanceBudgetAllocation.node_id)
        .join(FinanceBudgetSubmission)
        .where(
            FinanceBudgetAllocation.id == expense.allocation_id,
            FinanceBudgetSubmission.status == BudgetSubmissionStatus.APPROVED,
        )
    )
    total_amount = _budget_expense_total(body)
    await _assert_budget_expense_within_allocation(
        db,
        budget,
        plan,
        allocation,
        total_amount,
        exclude_expense_id=expense.id,
        existing_node_id=existing_node_id,
        existing_amount=expense.total_amount,
        existing_was_counted=existing_node_id is not None,
    )

    department_org_id = body.department_org_id or allocation.proposing_org_id
    if not await db.get(Org, department_org_id):
        raise HTTPException(400, "提出部門不存在")
    for evidence in body.evidence:
        validate_evidence_key(evidence.storage_key, budget.ledger_id)

    expense.allocation_id = allocation.id
    expense.department_org_id = department_org_id
    expense.entry_date = body.entry_date
    expense.purpose = body.purpose
    expense.advanced_by_name = body.advanced_by_name
    expense.total_amount = total_amount
    expense.note = body.note

    await db.execute(
        delete(FinanceBudgetExpenseItem).where(FinanceBudgetExpenseItem.expense_id == expense.id)
    )
    db.add_all(
        [
            FinanceBudgetExpenseItem(
                expense_id=expense.id,
                sort_order=index,
                name=item.name,
                unit_price=item.unit_price,
                tax_rate=item.tax_rate,
                quantity=item.quantity,
                unit=item.unit,
            )
            for index, item in enumerate(body.items)
        ]
    )
    db.add_all(
        [
            FinanceBudgetExpenseEvidence(
                expense_id=expense.id,
                uploaded_by_id=user_id,
                **evidence.model_dump(),
            )
            for evidence in body.evidence
        ]
    )
    await db.flush()
    return expense


async def update_budget_income_item(
    db: AsyncSession, budget_id: uuid.UUID, income_id: uuid.UUID, body: BudgetIncomeItemUpdate
) -> tuple[FinanceBudgetIncomeItem, int]:
    item = await db.get(FinanceBudgetIncomeItem, income_id)
    submission = await db.get(FinanceBudgetSubmission, item.submission_id) if item else None
    if not item or not submission or submission.budget_id != budget_id:
        raise HTTPException(404, "預算收入不存在")
    plan = await ApprovedBudgetPlan.load(db, budget_id)
    if item.submission_id not in plan.submission_ids:
        raise HTTPException(400, "只能編輯目前核定總表的收入")
    previous = item.amount
    for key, value in body.model_dump(exclude_unset=True).items():
        setattr(item, key, value)
    if item.quantity and item.unit_price and round(item.quantity * item.unit_price) != item.amount:
        item.unit_price = None
    await db.flush()
    return item, previous


async def budget_detail(db: AsyncSession, budget: FinanceBudget) -> dict:
    submissions = list(
        (
            await db.execute(
                select(FinanceBudgetSubmission)
                .where(FinanceBudgetSubmission.budget_id == budget.id)
                .order_by(FinanceBudgetSubmission.created_at)
            )
        ).scalars()
    )
    nodes = list(
        (
            await db.execute(
                select(FinanceBudgetNode)
                .where(FinanceBudgetNode.budget_id == budget.id, FinanceBudgetNode.is_active)
                .order_by(FinanceBudgetNode.sort_order, FinanceBudgetNode.name)
            )
        ).scalars()
    )
    allocations = list(
        (
            await db.execute(
                select(FinanceBudgetAllocation)
                .join(FinanceBudgetSubmission)
                .where(FinanceBudgetSubmission.budget_id == budget.id)
            )
        ).scalars()
    )
    income_items = list(
        (
            await db.execute(
                select(FinanceBudgetIncomeItem)
                .join(FinanceBudgetSubmission)
                .where(FinanceBudgetSubmission.budget_id == budget.id)
                .order_by(
                    FinanceBudgetIncomeItem.submission_id,
                    FinanceBudgetIncomeItem.source_row_number,
                )
            )
        ).scalars()
    )
    allocation_ids = [allocation.id for allocation in allocations]
    evidence_rows = (
        list(
            (
                await db.execute(
                    select(FinanceBudgetAllocationEvidence)
                    .where(FinanceBudgetAllocationEvidence.allocation_id.in_(allocation_ids))
                    .order_by(FinanceBudgetAllocationEvidence.created_at)
                )
            ).scalars()
        )
        if allocation_ids
        else []
    )
    evidence_by_allocation: dict[uuid.UUID, list[FinanceBudgetAllocationEvidence]] = {}
    for evidence in evidence_rows:
        evidence_by_allocation.setdefault(evidence.allocation_id, []).append(evidence)
    plan = ApprovedBudgetPlan(submissions)
    totals = plan.allocated_amounts(allocations)
    used: dict[uuid.UUID, int] = {}
    direct_used_rows = (
        await db.execute(
            select(FinanceBudgetAllocation.node_id, func.sum(FinanceBudgetExpense.total_amount))
            .join(
                FinanceBudgetExpense,
                FinanceBudgetExpense.allocation_id == FinanceBudgetAllocation.id,
            )
            .join(
                FinanceBudgetSubmission,
                FinanceBudgetSubmission.id == FinanceBudgetAllocation.submission_id,
            )
            .where(
                FinanceBudgetExpense.budget_id == budget.id,
                FinanceBudgetSubmission.status == BudgetSubmissionStatus.APPROVED,
            )
            .group_by(FinanceBudgetAllocation.node_id)
        )
    ).all()
    for node_id, amount in direct_used_rows:
        used[node_id] = used.get(node_id, 0) + int(amount or 0)
    expenses = await _budget_expense_details(db, budget.id)
    return {
        "id": budget.id,
        "ledger_id": budget.ledger_id,
        "period_id": budget.period_id,
        "name": budget.name,
        "is_public": budget.is_public,
        "submissions": submissions,
        "allocations": [
            {
                "id": allocation.id,
                "submission_id": allocation.submission_id,
                "node_id": allocation.node_id,
                "amount": allocation.amount,
                "is_new": allocation.is_new,
                "quantity": allocation.quantity,
                "unit": allocation.unit,
                "unit_price": allocation.unit_price,
                "note": allocation.note,
                "proposed_by_id": allocation.proposed_by_id,
                "proposing_org_id": allocation.proposing_org_id,
                "evidence": [
                    {
                        "id": evidence.id,
                        "storage_key": evidence.storage_key,
                        "filename": evidence.filename,
                        "content_type": evidence.content_type,
                        "file_size": evidence.file_size,
                        "note": evidence.note,
                        "uploaded_at": evidence.created_at,
                        "url": f"/finance/budget-evidence/{evidence.id}",
                    }
                    for evidence in evidence_by_allocation.get(allocation.id, [])
                ],
            }
            for allocation in allocations
        ],
        "income_items": income_items,
        "income_records": await income_records(db, budget.id),
        "expenses": expenses,
        "current_plan": plan.project(allocations, nodes, income_items, expenses),
        "nodes": [
            {
                "id": node.id,
                "budget_id": node.budget_id,
                "parent_id": node.parent_id,
                "name": node.name,
                "sort_order": node.sort_order,
                "allocated_amount": totals.get(node.id, 0),
                "used_amount": used.get(node.id, 0),
                "remaining_amount": totals.get(node.id, 0) - used.get(node.id, 0),
            }
            for node in nodes
        ],
    }


async def set_budget_publication(
    db: AsyncSession, budget: FinanceBudget, is_public: bool
) -> FinanceBudget:
    if is_public:
        approved_initial = await db.scalar(
            select(FinanceBudgetSubmission.id).where(
                FinanceBudgetSubmission.budget_id == budget.id,
                FinanceBudgetSubmission.kind == "initial",
                FinanceBudgetSubmission.status == BudgetSubmissionStatus.APPROVED,
            )
        )
        if not approved_initial:
            raise HTTPException(400, "初始預算案核准後才能開放議員檢視")
    budget.is_public = is_public
    await db.flush()
    return budget


async def set_submission_council_review_publication(
    db: AsyncSession, submission: FinanceBudgetSubmission, is_public: bool
) -> FinanceBudgetSubmission:
    if is_public and submission.status not in {
        BudgetSubmissionStatus.DRAFT,
        BudgetSubmissionStatus.SUBMITTED,
        BudgetSubmissionStatus.RETURNED,
    }:
        raise HTTPException(400, "只有草案、待審或退回補正的預算案可以開放議員審理")
    submission.is_council_review_public = is_public
    await db.flush()
    return submission
