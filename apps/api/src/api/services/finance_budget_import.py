"""Excel 預算工作簿欄位解析。"""

from __future__ import annotations

import re
from decimal import ROUND_HALF_UP, Decimal
from itertools import islice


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


def _parse_loaded_budget_workbook(
    workbook, *, full_snapshot: bool = True
) -> tuple[list[dict], list[dict], list[str]]:
    from defusedxml import ElementTree
    from defusedxml.common import DefusedXmlException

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
