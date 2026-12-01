import type { CalendarEventOut } from "./types";

const TZ = "Asia/Taipei";

/** 台北時區的 YYYY-MM-DD。 */
export function taipeiDate(value: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(value);
}

export function taipeiTime(value: string): string {
  return new Intl.DateTimeFormat("zh-TW", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value));
}

function addDays(day: string, amount: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

/** 某月的第一天，month 為 "YYYY-MM"。 */
export function monthStart(month: string): string {
  return `${month}-01`;
}

export function shiftMonth(month: string, amount: number): string {
  const [year, value] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, value - 1 + amount, 1));
  return date.toISOString().slice(0, 7);
}

/** 位移月份並保留日期；目標月份沒有該日時取該月最後一天。 */
export function shiftDateByMonths(day: string, amount: number): string {
  const [year, month, dayOfMonth] = day.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + amount, 1));
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(dayOfMonth, lastDay));
  return date.toISOString().slice(0, 10);
}

/** 週一開頭的月曆格：每格是日期字串，非當月的格子為 null。 */
export function monthGrid(month: string): (string | null)[][] {
  const first = monthStart(month);
  const weekday = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const cells: (string | null)[] = [
    ...Array<null>(weekday).fill(null),
    ...Array.from({ length: days }, (_, index) => addDays(first, index)),
  ];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, row) => cells.slice(row * 7, row * 7 + 7));
}

export type CalendarDateRange<T> = { key: string; start: string; end: string; value: T };
export type CalendarWeekSegment<T> = CalendarDateRange<T> & {
  startColumn: number;
  endColumn: number;
  lane: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
};

/** 將跨日活動切成週內連續區段，重疊活動會放在不同列。 */
export function calendarWeekSegments<T>(month: string, ranges: CalendarDateRange<T>[]): CalendarWeekSegment<T>[][] {
  return monthGrid(month).map((week) => {
    const dates = week.filter((day): day is string => day !== null);
    if (dates.length === 0) return [];
    const first = dates[0];
    const last = dates[dates.length - 1];
    const segments = ranges.flatMap((range) => {
      const end = range.end < range.start ? range.start : range.end;
      if (end <= range.start || range.start > last || end < first) return [];
      const covered = week.flatMap((day, column) =>
        day && day >= range.start && day <= end ? [column] : [],
      );
      if (covered.length === 0) return [];
      return [{
        ...range,
        end,
        startColumn: covered[0],
        endColumn: covered[covered.length - 1],
        lane: 0,
        continuesBefore: range.start < first,
        continuesAfter: end > last,
      }];
    }).sort((left, right) => left.startColumn - right.startColumn
      || right.endColumn - left.endColumn || left.key.localeCompare(right.key));

    const laneEnds: number[] = [];
    for (const segment of segments) {
      let lane = laneEnds.findIndex((endColumn) => endColumn < segment.startColumn);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = segment.endColumn;
      segment.lane = lane;
    }
    return segments;
  });
}

/** 月／日格式；跨日活動同時顯示起訖日。 */
export function calendarDateRange(start: string, end = start): string {
  const label = (day: string) => `${day.slice(5, 7)}/${day.slice(8, 10)}`;
  return start === end ? label(start) : `${label(start)}–${label(end)}`;
}

/** 依日期分組；跨日活動在每一天都會出現。 */
export function eventsByDay(events: CalendarEventOut[], firstDay?: string, lastDay?: string): Map<string, CalendarEventOut[]> {
  const map = new Map<string, CalendarEventOut[]>();
  for (const event of events) {
    let day = firstDay && firstDay > event.date ? firstDay : event.date;
    const eventLast = event.end_date ?? event.date;
    const last = lastDay && lastDay < eventLast ? lastDay : eventLast;
    for (let guard = 0; day <= last && guard < 3660; guard += 1) {
      map.set(day, [...(map.get(day) ?? []), event]);
      day = addDays(day, 1);
    }
  }
  return map;
}

function compact(day: string): string {
  return day.replaceAll("-", "");
}

function utcStamp(value: string): string {
  return new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/** 單一活動的「加到 Google 日曆」網址。 */
export function googleEventUrl(event: CalendarEventOut, siteOrigin: string): string {
  const dates = event.starts_at
    ? `${utcStamp(event.starts_at)}/${utcStamp(event.ends_at ?? new Date(new Date(event.starts_at).getTime() + 3_600_000).toISOString())}`
    : `${compact(event.date)}/${compact(addDays(event.end_date ?? event.date, 1))}`;
  const link = event.url ? new URL(event.url, siteOrigin).toString() : "";
  const links = (event.related_links ?? []).map((item) => `${item.label}：${new URL(item.url, siteOrigin).toString()}`);
  const details = [event.summary, link, ...links].filter(Boolean).join("\n");
  const params = new URLSearchParams({ action: "TEMPLATE", text: `${event.source_name}｜${event.title}`, dates, ctz: TZ });
  if (details) params.set("details", details);
  if (event.location) params.set("location", event.location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** 訂閱整份行事曆到 Google 日曆；Google 以 webcal 位址加入訂閱。 */
export function googleSubscribeUrl(icsUrl: string): string {
  const webcal = icsUrl.replace(/^https?:\/\//, "webcal://");
  return `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`;
}
