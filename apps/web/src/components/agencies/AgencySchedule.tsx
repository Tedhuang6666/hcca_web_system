import AgencyLink from "@/components/agencies/AgencyLink";
import { taipeiTime } from "@/lib/calendar";
import type { AgencyEntryOut } from "@/lib/types";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

/** date-only 字串（YYYY-MM-DD）以曆日計算，不受瀏覽器時區影響。 */
export function dayParts(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  return { year, month, date, weekday: WEEKDAYS[new Date(Date.UTC(year, month - 1, date)).getUTCDay()] };
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function relativeDay(day: string, today: string): string {
  const diff = daysBetween(today, day);
  if (diff === 0) return "今天";
  if (diff === 1) return "明天";
  return diff > 1 ? `${diff} 天後` : "已結束";
}

export function shortDate(day: string): string {
  const { month, date, weekday } = dayParts(day);
  return `${month}/${date}（${weekday}）`;
}

/** 「12/2 – 12/24」；跨年或不在今年才帶年份。 */
export function dateRange(start: string | null | undefined, end: string | null | undefined, today: string): string {
  if (!start) return "";
  const from = dayParts(start);
  const to = end && end !== start ? dayParts(end) : null;
  const withYear = from.year !== dayParts(today).year || (to !== null && to.year !== from.year);
  const format = (part: ReturnType<typeof dayParts>) =>
    withYear ? `${part.year}/${part.month}/${part.date}` : `${part.month}/${part.date}`;
  return to ? `${format(from)} – ${format(to)}` : format(from);
}

export function entryTime(entry: AgencyEntryOut): string {
  if (entry.time_slots?.length) {
    return entry.time_slots.map((slot) => `${slot.start_time.slice(0, 5)}–${slot.end_time.slice(0, 5)}`).join("、");
  }
  if (!entry.starts_at) return "";
  return `${taipeiTime(entry.starts_at)}${entry.ends_at ? `–${taipeiTime(entry.ends_at)}` : ""}`;
}

export const lastDay = (entry: AgencyEntryOut) => entry.end_on ?? entry.occurred_on ?? "";

export function sortEntries(entries: AgencyEntryOut[]): AgencyEntryOut[] {
  return entries
    .filter((entry) => entry.occurred_on)
    .sort((a, b) => (a.occurred_on ?? "").localeCompare(b.occurred_on ?? "") || (a.starts_at ?? "").localeCompare(b.starts_at ?? ""));
}

/** 依月份分段的日程；已結束的轉灰，下一個以金色標示。 */
export default function AgencySchedule({ entries, today, nextId, topicNames = {} }: {
  entries: AgencyEntryOut[];
  today: string;
  nextId?: string;
  topicNames?: Record<string, string>;
}) {
  const months = new Map<string, AgencyEntryOut[]>();
  for (const entry of sortEntries(entries)) {
    const key = (entry.occurred_on ?? "").slice(0, 7);
    months.set(key, [...(months.get(key) ?? []), entry]);
  }
  return (
    <div className="agency-schedule">
      {[...months].map(([key, items]) => {
        const [year, month] = key.split("-").map(Number);
        return (
          <div key={key}>
            <h3 className="agency-schedule-month">{year} 年 {month} 月</h3>
            <ol className="agency-schedule-list">
              {items.map((entry) => {
                const day = dayParts(entry.occurred_on ?? today);
                const past = lastDay(entry) < today;
                const next = entry.id === nextId;
                const topic = entry.topic_id ? topicNames[entry.topic_id] : undefined;
                const details = [
                  entry.end_on && entry.end_on !== entry.occurred_on ? `至 ${shortDate(entry.end_on)}` : "",
                  entryTime(entry),
                  entry.location ?? "",
                  topic && topic !== entry.title ? topic : "",
                ].filter(Boolean);
                return (
                  <li key={entry.id} data-state={past ? "past" : next ? "next" : undefined}>
                    <time className="agency-schedule-day" dateTime={entry.occurred_on ?? undefined}>
                      <span className="agency-day-num">{day.date}</span>
                      <span className="agency-day-weekday">週{day.weekday}</span>
                    </time>
                    <div className="agency-schedule-body">
                      <p className="agency-schedule-title">{entry.title}</p>
                      {details.length > 0 && (
                        <p className="agency-meta">{details.map((text) => <span key={text}>{text}</span>)}</p>
                      )}
                      {entry.summary && <p className="agency-summary">{entry.summary}</p>}
                      {entry.link_url && <AgencyLink href={entry.link_url} title={entry.title} />}
                    </div>
                    {(past || next) && <span className="agency-schedule-state">{past ? "已結束" : "下一個"}</span>}
                  </li>
                );
              })}
            </ol>
          </div>
        );
      })}
    </div>
  );
}
