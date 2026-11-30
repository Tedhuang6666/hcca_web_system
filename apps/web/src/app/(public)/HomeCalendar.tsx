"use client";

import Link from "next/link";
import { CalendarPlus, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import PublicLoadFailure from "@/components/site/PublicLoadFailure";
import { agenciesApi } from "@/lib/api";
import { BRANDING } from "@/lib/branding";
import {
  eventsByDay,
  googleEventUrl,
  googleSubscribeUrl,
  monthGrid,
  shiftMonth,
  taipeiDate,
  taipeiTime,
} from "@/lib/calendar";
import { apiUrl } from "@/lib/config";
import type { CalendarEventOut } from "@/lib/types";

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];
const MONTHS_SHOWN = 3;

function dayLabel(day: string): string {
  const date = new Date(`${day}T00:00:00+08:00`);
  return new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", weekday: "short" }).format(date);
}

function EventTime({ event }: { event: CalendarEventOut }) {
  if (event.time_slots?.length) {
    return <span>{event.time_slots.map((slot) =>
      `${slot.start_time.slice(0, 5)}–${slot.end_time.slice(0, 5)}`,
    ).join("、")}</span>;
  }
  if (!event.starts_at) return null;
  return <span>{taipeiTime(event.starts_at)}{event.ends_at ? `–${taipeiTime(event.ends_at)}` : ""}</span>;
}

export default function HomeCalendar({ events, firstMonth }: {
  events: CalendarEventOut[] | null;
  firstMonth: string;
}) {
  const [month, setMonth] = useState(firstMonth);
  const [origin, setOrigin] = useState(`https://${BRANDING.domain}`);
  const [memberAgencyIds, setMemberAgencyIds] = useState<Set<string>>(() => new Set());
  useEffect(() => { setOrigin(window.location.origin); }, []);
  useEffect(() => {
    let active = true;
    agenciesApi.calendarAudience()
      .then((ids) => { if (active) setMemberAgencyIds(new Set(ids)); })
      .catch(() => { if (active) setMemberAgencyIds(new Set()); });
    return () => { active = false; };
  }, []);

  const isPrimary = (event: CalendarEventOut) => event.emphasis_audience === "all"
    || (event.emphasis_audience === "agency_members" && Boolean(event.agency_id && memberAgencyIds.has(event.agency_id)));

  const today = taipeiDate(new Date());
  const lastMonth = shiftMonth(firstMonth, MONTHS_SHOWN - 1);
  const byDay = useMemo(() => eventsByDay(events ?? [], `${month}-01`, `${shiftMonth(month, 1)}-01`), [events, month]);
  const monthEvents = (events ?? []).filter((event) =>
    event.date < `${shiftMonth(month, 1)}-01` && (event.end_date ?? event.date) >= `${month}-01`);
  const icsUrl = new URL(apiUrl("/agencies/calendar.ics"), origin).toString();
  const [year, monthNumber] = month.split("-").map(Number);

  return (
    <section className="campus-calendar" aria-labelledby="campus-calendar-title">
      <div className="campus-section-heading">
        <h2 id="campus-calendar-title">重要日程</h2>
        <div className="campus-calendar-subscribe">
          <a href={googleSubscribeUrl(icsUrl)} target="_blank" rel="noopener noreferrer">
            <CalendarPlus size={16} aria-hidden />訂閱到 Google 日曆
          </a>
          <a href={icsUrl}>iCal</a>
        </div>
      </div>

      {events === null ? (
        <PublicLoadFailure message="無法取得行事曆" />
      ) : (
        <div className="campus-calendar-layout">
          <div className="campus-calendar-month">
            <div className="campus-calendar-nav">
              <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} disabled={month <= firstMonth} aria-label="上個月">
                <ChevronLeft size={18} aria-hidden />
              </button>
              <strong aria-live="polite">{year} 年 {monthNumber} 月</strong>
              <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= lastMonth} aria-label="下個月">
                <ChevronRight size={18} aria-hidden />
              </button>
            </div>
            <table className="campus-calendar-grid">
              <thead>
                <tr>{WEEKDAYS.map((day) => <th key={day} scope="col">{day}</th>)}</tr>
              </thead>
              <tbody key={month}>
                {monthGrid(month).map((week, row) => (
                  <tr key={row}>
                    {week.map((day, column) => {
                      const items = day ? byDay.get(day) ?? [] : [];
                      return (
                        <td key={day ?? `blank-${row}-${column}`} data-today={day === today || undefined} data-has-events={items.length > 0 || undefined}>
                          {day && (
                            <>
                              <span className="campus-calendar-day">{Number(day.slice(8))}</span>
                              {items.slice(0, 2).map((item) => (
                                <span key={item.id} className="campus-calendar-chip" data-source={item.source}
                                  data-prominence={isPrimary(item) ? "primary" : "secondary"}>{item.title}</span>
                              ))}
                              {items.length > 2 && <span className="campus-calendar-more">另 {items.length - 2} 項</span>}
                            </>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="campus-calendar-list">
            {monthEvents.length === 0 ? (
              <p className="campus-empty">這個月沒有排定的日程</p>
            ) : (
              <ul>
                {monthEvents.map((event) => (
                  <li key={event.id} data-prominence={isPrimary(event) ? "primary" : "secondary"}>
                    <time dateTime={event.date}>{dayLabel(event.date)}</time>
                    <div>
                      <p className="campus-meta">
                        <span>{event.source_name}</span>
                        {event.topic_name && <span>{event.topic_name}</span>}
                        <EventTime event={event} />
                        {event.location && <span>{event.location}</span>}
                      </p>
                      {event.url ? <Link href={event.url}>{event.title}</Link> : <strong>{event.title}</strong>}
                      {event.related_links && event.related_links.length > 0 && (
                        <div className="campus-calendar-subscribe">
                          {event.related_links.map((link) => <a key={`${link.url}:${link.label}`} href={link.url} {...(/^https?:\/\//.test(link.url) ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{link.label}</a>)}
                        </div>
                      )}
                      {event.source !== "google" && (
                        event.time_slots?.length ? (
                          <div className="campus-calendar-subscribe">
                            {event.time_slots.map((slot, index) => {
                              const startsAt = new Date(`${event.date}T${slot.start_time.slice(0, 5)}:00+08:00`).toISOString();
                              const endsAt = new Date(`${event.date}T${slot.end_time.slice(0, 5)}:00+08:00`).toISOString();
                              return (
                                <a key={`${slot.start_time}:${index}`} className="campus-calendar-add"
                                  href={googleEventUrl({ ...event, starts_at: startsAt, ends_at: endsAt }, origin)}
                                  target="_blank" rel="noopener noreferrer">
                                  加到 Google 日曆（{slot.start_time.slice(0, 5)}–{slot.end_time.slice(0, 5)}）
                                </a>
                              );
                            })}
                          </div>
                        ) : (
                          <a className="campus-calendar-add" href={googleEventUrl(event, origin)} target="_blank" rel="noopener noreferrer">
                            加到 Google 日曆
                          </a>
                        )
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
