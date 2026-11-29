"""Bounded monthly calendar recurrence; dates are Taipei calendar days."""

from __future__ import annotations

from calendar import monthrange
from datetime import date


def monthly_occurrences(
    first: date, start: date, end: date, rule: str, until: date | None
) -> list[date]:
    if end < first or end < start:
        return []
    first_month = first.year * 12 + first.month - 1
    start_month = max(first_month, start.year * 12 + start.month - 1)
    last_month = end.year * 12 + end.month - 1
    result: list[date] = []
    for month_index in range(start_month, last_month + 1):
        year, month0 = divmod(month_index, 12)
        month = month0 + 1
        days = monthrange(year, month)[1]
        if rule == "monthly_date":
            day = first.day
        elif rule == "monthly_weekday":
            first_weekday = date(year, month, 1).weekday()
            ordinal = (first.day - 1) // 7
            day = 1 + (first.weekday() - first_weekday) % 7 + ordinal * 7
        else:
            return []
        if day > days:
            continue
        occurrence = date(year, month, day)
        if (
            first <= occurrence <= end
            and occurrence >= start
            and (until is None or occurrence <= until)
        ):
            result.append(occurrence)
    return result
