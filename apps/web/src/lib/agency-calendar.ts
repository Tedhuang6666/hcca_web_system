import type { AgencyEntryOut } from "./types";

const DAY = 86_400_000;
const utcDate = (day: string) => new Date(`${day}T00:00:00Z`);

export function calendarOccurrences(entry: AgencyEntryOut, month: string): { day: string; end: string }[] {
  if (!entry.occurred_on) return [];
  const first = utcDate(entry.occurred_on);
  const length = entry.end_on ? Math.max(0, (utcDate(entry.end_on).getTime() - first.getTime()) / DAY) : 0;
  const rangeStart = new Date(utcDate(`${month}-01`).getTime() - length * DAY);
  const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));
  if (!entry.repeat_rule) return [{ day: entry.occurred_on, end: entry.end_on ?? entry.occurred_on }];
  const firstIndex = first.getUTCFullYear() * 12 + first.getUTCMonth();
  const rangeIndex = rangeStart.getUTCFullYear() * 12 + rangeStart.getUTCMonth();
  const lastIndex = monthEnd.getUTCFullYear() * 12 + monthEnd.getUTCMonth();
  const result: { day: string; end: string }[] = [];
  for (let index = Math.max(firstIndex, rangeIndex); index <= lastIndex; index += 1) {
    const year = Math.floor(index / 12), monthNumber = index % 12;
    const days = new Date(Date.UTC(year, monthNumber + 1, 0)).getUTCDate();
    let dayNumber = first.getUTCDate();
    if (entry.repeat_rule === "monthly_weekday") {
      const weekday = new Date(Date.UTC(year, monthNumber, 1)).getUTCDay();
      dayNumber = 1 + (first.getUTCDay() - weekday + 7) % 7 + Math.floor((first.getUTCDate() - 1) / 7) * 7;
    }
    if (dayNumber > days) continue;
    const candidate = new Date(Date.UTC(year, monthNumber, dayNumber));
    const day = candidate.toISOString().slice(0, 10);
    if (day < entry.occurred_on || (entry.repeat_until && day > entry.repeat_until) || entry.excluded_dates?.includes(day)) continue;
    result.push({ day, end: new Date(candidate.getTime() + length * DAY).toISOString().slice(0, 10) });
  }
  return result;
}

export function entryAtOccurrence(entry: AgencyEntryOut, day: string): AgencyEntryOut {
  if (!entry.occurred_on) return entry;
  const offset = utcDate(day).getTime() - utcDate(entry.occurred_on).getTime();
  const shift = (value: string | null | undefined) => value ? new Date(new Date(value).getTime() + offset).toISOString() : null;
  return { ...entry, occurred_on: day, end_on: entry.end_on ? new Date(utcDate(entry.end_on).getTime() + offset).toISOString().slice(0, 10) : null,
    starts_at: shift(entry.starts_at), ends_at: shift(entry.ends_at) };
}
