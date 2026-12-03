"use client";

import Link from "next/link";
import { CalendarPlus, ChevronLeft, ChevronRight, ExternalLink, Star } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import PublicLoadFailure from "@/components/site/PublicLoadFailure";
import { agenciesApi } from "@/lib/api";
import { BRANDING } from "@/lib/branding";
import {
  calendarDateRange,
  calendarWeekSegments,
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

function calendarActionLabel(title: string, date: string, time?: string) {
  return `加到 Google 日曆：${title}（${date}${time ? ` ${time}` : ""}）（另開分頁）`;
}

function timeSlotOccurrences(event: CalendarEventOut, month: string) {
  const days = eventsByDay([event], `${month}-01`, `${shiftMonth(month, 1)}-01`).keys();
  return Array.from(days).filter((day) => day.startsWith(month)).flatMap((day) =>
    (event.time_slots ?? []).map((slot, index) => ({ day, slot, index })),
  );
}

export default function HomeCalendar({ events, firstMonth }: {
  events: CalendarEventOut[] | null;
  firstMonth: string;
}) {
  const [month, setMonth] = useState(firstMonth);
  const [additionalEvents, setAdditionalEvents] = useState<CalendarEventOut[]>([]);
  const [loadingMonth, setLoadingMonth] = useState<string | null>(null);
  const [failedMonth, setFailedMonth] = useState<string | null>(null);
  const loadedMonths = useRef(new Set(
    Array.from({ length: MONTHS_SHOWN }, (_, index) => shiftMonth(firstMonth, index)),
  ));
  const [origin, setOrigin] = useState(`https://${BRANDING.domain}`);
  const [memberAgencyIds, setMemberAgencyIds] = useState<Set<string>>(() => new Set());
  useEffect(() => { setOrigin(window.location.origin); }, []);
  useEffect(() => {
    setLoadingMonth(null);
    setFailedMonth(null);
    if (events === null || loadedMonths.current.has(month)) return;

    let active = true;
    setLoadingMonth(month);
    const endDate = new Date(`${shiftMonth(month, 1)}-01T00:00:00Z`);
    endDate.setUTCDate(0);
    agenciesApi.calendar(`${month}-01`, endDate.toISOString().slice(0, 10))
      .then((monthEvents) => {
        if (!active) return;
        loadedMonths.current.add(month);
        setAdditionalEvents((current) => {
          const combined = new Map(current.map((event) => [event.id, event]));
          monthEvents.forEach((event) => combined.set(event.id, event));
          return [...combined.values()];
        });
      })
      .catch(() => { if (active) setFailedMonth(month); })
      .finally(() => { if (active) setLoadingMonth(null); });

    return () => { active = false; };
  }, [events, month]);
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
  const calendarEvents = useMemo(() => {
    if (events === null) return null;
    const combined = new Map(events.map((event) => [event.id, event]));
    additionalEvents.forEach((event) => combined.set(event.id, event));
    return [...combined.values()];
  }, [additionalEvents, events]);
  const byDay = useMemo(() => eventsByDay(calendarEvents ?? [], `${month}-01`, `${shiftMonth(month, 1)}-01`), [calendarEvents, month]);
  const monthEvents = useMemo(() => (calendarEvents ?? []).filter((event) =>
    event.date < `${shiftMonth(month, 1)}-01` && (event.end_date ?? event.date) >= `${month}-01`), [calendarEvents, month]);
  const weekSegments = useMemo(() => calendarWeekSegments(month, monthEvents
    .filter((event) => (event.end_date ?? event.date) > event.date)
    .map((event) => ({ key: event.id, start: event.date, end: event.end_date ?? event.date, value: event }))), [month, monthEvents]);
  const icsUrl = new URL(apiUrl("/agencies/calendar.ics"), origin).toString();
  const [year, monthNumber] = month.split("-").map(Number);

  return (
    <section className="campus-calendar" aria-labelledby="campus-calendar-title">
      <div className="campus-section-heading">
        <h2 id="campus-calendar-title">重要日程</h2>
        <div className="campus-calendar-subscribe">
          <a href={googleSubscribeUrl(icsUrl)} target="_blank" rel="noopener noreferrer">
            <CalendarPlus size={16} aria-hidden />訂閱到 Google 日曆
            <ExternalLink size={13} aria-hidden="true" className="ml-1 inline-block align-[-0.15em]" />
            <span className="sr-only">（另開分頁）</span>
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
              <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="上個月">
                <ChevronLeft size={18} aria-hidden />
              </button>
              <strong aria-live="polite">{year} 年 {monthNumber} 月</strong>
              <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="下個月">
                <ChevronRight size={18} aria-hidden />
              </button>
            </div>
            <table className="campus-calendar-grid">
              <thead>
                <tr>{WEEKDAYS.map((day) => <th key={day} scope="col">{day}</th>)}</tr>
              </thead>
              <tbody key={month}>
                {monthGrid(month).map((week, row) => {
                  const segments = weekSegments[row] ?? [];
                  const laneCount = segments.length ? Math.max(...segments.map((segment) => segment.lane)) + 1 : 0;
                  return (
                    <Fragment key={row}>
                      <tr>
                        {week.map((day, column) => {
                          const items = day ? byDay.get(day) ?? [] : [];
                          const singleDayItems = items.filter((item) => (item.end_date ?? item.date) === item.date);
                          return (
                            <td key={day ?? `blank-${row}-${column}`} data-today={day === today || undefined} data-has-events={items.length > 0 || undefined}>
                              {day && (
                                <>
                                  <span className="campus-calendar-day">{Number(day.slice(8))}</span>
                                  {singleDayItems.slice(0, 2).map((item) => (
                                    <span key={item.id} className="campus-calendar-chip" data-source={item.source}
                                      data-prominence={isPrimary(item) ? "primary" : "secondary"}>{item.title}</span>
                                  ))}
                                  {items.length > 0 && <span className="campus-calendar-count" aria-label={`${items.length} 項日程`}>{items.length}</span>}
                                  {singleDayItems.length > 2 && <span className="campus-calendar-more">另 {singleDayItems.length - 2} 項</span>}
                                </>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                      {Array.from({ length: laneCount }, (_, lane) => {
                        const cells: ReactNode[] = [];
                        let column = 0;
                        while (column < 7) {
                          const segment = segments.find((item) => item.lane === lane && item.startColumn === column);
                          if (!segment) {
                            cells.push(<td key={`gap-${column}`} aria-hidden="true" />);
                            column += 1;
                            continue;
                          }
                          const event = segment.value;
                          cells.push(
                            <td key={segment.key} colSpan={segment.endColumn - segment.startColumn + 1}>
                              <span className="campus-calendar-span" data-prominence={isPrimary(event) ? "primary" : "secondary"}
                                data-continues-before={segment.continuesBefore || undefined}
                                data-continues-after={segment.continuesAfter || undefined} title={event.title}>
                                {segment.continuesBefore && <span aria-hidden="true">↤ </span>}
                                {event.title}
                                {segment.continuesAfter && <span aria-hidden="true"> ↦</span>}
                              </span>
                            </td>,
                          );
                          column = segment.endColumn + 1;
                        }
                        return <tr key={`span-${lane}`} className="campus-calendar-span-row">{cells}</tr>;
                      })}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="campus-calendar-list">
            {loadingMonth === month ? (
              <p className="campus-empty" role="status">載入行事曆中…</p>
            ) : failedMonth === month ? (
              <p className="campus-empty" role="alert">無法取得行事曆，請切換月份後再返回重試。</p>
            ) : monthEvents.length === 0 ? (
              <p className="campus-empty">這個月沒有排定的日程</p>
            ) : (
              <ul>
                {monthEvents.map((event) => (
                  <li key={event.id} data-prominence={isPrimary(event) ? "primary" : "secondary"}>
                    <time dateTime={event.date} aria-label={`${dayLabel(event.date)}${event.end_date && event.end_date !== event.date ? ` 至 ${dayLabel(event.end_date)}` : ""}`}>
                      {calendarDateRange(event.date, event.end_date ?? event.date)}
                    </time>
                    <div className="campus-calendar-event">
                      <p className="campus-meta">
                        <span>{event.source_name}</span>
                        {event.topic_name && <span>{event.topic_name}</span>}
                        <EventTime event={event} />
                        {event.location && <span>{event.location}</span>}
                      </p>
                      {isPrimary(event) && <span className="campus-calendar-priority"><Star size={12} strokeWidth={2.25} aria-hidden />重點</span>}
                      {event.url ? <Link href={event.url}>{event.title}</Link> : <strong>{event.title}</strong>}
                      {event.related_links && event.related_links.length > 0 && (
                        <div className="campus-calendar-subscribe">
                          {event.related_links.map((link) => {
                            const opensNewTab = /^https?:\/\//.test(link.url);
                            return (
                              <a
                                key={`${link.url}:${link.label}`}
                                href={link.url}
                                {...(opensNewTab ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                              >
                                {link.label}
                                {opensNewTab && (
                                  <>
                                    <ExternalLink size={12} aria-hidden="true" />
                                    <span className="sr-only">（另開分頁）</span>
                                  </>
                                )}
                              </a>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    {event.source !== "google" && (
                      <div className="campus-calendar-event-actions">
                        {event.time_slots?.length ? (
                          timeSlotOccurrences(event, month).map(({ day, slot, index }) => {
                            const startTime = slot.start_time.slice(0, 5);
                            const endTime = slot.end_time.slice(0, 5);
                            const startsAt = new Date(`${day}T${startTime}:00+08:00`).toISOString();
                            const endsAt = new Date(`${day}T${endTime}:00+08:00`).toISOString();
                            return (
                              <a key={`${day}:${slot.start_time}:${index}`} className="campus-calendar-add"
                                href={googleEventUrl({ ...event, starts_at: startsAt, ends_at: endsAt }, origin)}
                                aria-label={calendarActionLabel(event.title, calendarDateRange(day), `${startTime}–${endTime}`)}
                                target="_blank" rel="noopener noreferrer">
                                <CalendarPlus size={18} aria-hidden />
                                <ExternalLink size={12} aria-hidden="true" className="absolute right-0.5 top-0.5" />
                              </a>
                            );
                          })
                        ) : (
                          <a className="campus-calendar-add" href={googleEventUrl(event, origin)}
                            aria-label={calendarActionLabel(
                              event.title,
                              calendarDateRange(event.date, event.end_date ?? event.date),
                              event.starts_at
                                ? `${taipeiTime(event.starts_at)}${event.ends_at ? `–${taipeiTime(event.ends_at)}` : ""}`
                                : undefined,
                            )}
                            target="_blank" rel="noopener noreferrer">
                            <CalendarPlus size={18} aria-hidden />
                            <ExternalLink size={12} aria-hidden="true" className="absolute right-0.5 top-0.5" />
                          </a>
                        )}
                      </div>
                    )}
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
