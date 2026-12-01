import { describe, expect, it } from "vitest";

import {
  eventsByDay,
  calendarDateRange,
  calendarWeekSegments,
  googleEventUrl,
  googleSubscribeUrl,
  monthGrid,
  shiftDateByMonths,
  shiftMonth,
  taipeiDate,
} from "./calendar";
import type { CalendarEventOut } from "./types";

function event(overrides: Partial<CalendarEventOut>): CalendarEventOut {
  return {
    id: "agency:1", source: "agency", date: "2026-12-07", end_date: null, starts_at: null,
    ends_at: null, title: "常會", summary: null, location: null, url: "/agencies/council#session",
    source_name: "學生議會", branch: "legislative", time_slots: [], show_in_ticker: true,
    emphasis_audience: "none", ...overrides,
  };
}

describe("calendar helpers", () => {
  it("builds a Monday-first month grid", () => {
    const grid = monthGrid("2026-12");
    expect(grid[0]).toEqual([null, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(grid.flat().filter(Boolean)).toHaveLength(31);
    expect(grid.every((week) => week.length === 7)).toBe(true);
  });

  it("shifts months across years and reads Taipei dates", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftDateByMonths("2026-12-01", 1)).toBe("2027-01-01");
    expect(shiftDateByMonths("2024-01-31", 1)).toBe("2024-02-29");
    expect(shiftDateByMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(taipeiDate(new Date("2026-12-31T16:30:00Z"))).toBe("2027-01-01");
  });

  it("spreads multi-day events across each day", () => {
    const map = eventsByDay([event({ date: "2026-12-05", end_date: "2026-12-06" })]);
    expect([...map.keys()]).toEqual(["2026-12-05", "2026-12-06"]);
  });

  it("joins multi-day events into weekly segments and separates overlaps", () => {
    const weeks = calendarWeekSegments("2026-12", [
      { key: "range", start: "2026-12-29", end: "2027-01-02", value: "跨月日程" },
      { key: "overlap", start: "2026-12-30", end: "2026-12-31", value: "重疊日程" },
    ]);
    expect(weeks[4]).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: "range", startColumn: 1, endColumn: 3, lane: 0, continuesAfter: true }),
      expect.objectContaining({ key: "overlap", startColumn: 2, endColumn: 3, lane: 1 }),
    ]));
  });

  it("formats single dates and date ranges", () => {
    expect(calendarDateRange("2026-12-03")).toBe("12/03");
    expect(calendarDateRange("2026-12-03", "2026-12-05")).toBe("12/03–12/05");
  });

  it("creates Google Calendar template links for all-day and timed events", () => {
    const allDay = new URL(googleEventUrl(event({}), "https://hcca.tw"));
    expect(allDay.searchParams.get("dates")).toBe("20261207/20261208");
    expect(allDay.searchParams.get("text")).toBe("學生議會｜常會");
    expect(allDay.searchParams.get("details")).toBe("https://hcca.tw/agencies/council#session");

    const timed = new URL(googleEventUrl(event({
      starts_at: "2026-12-03T11:00:00Z", ends_at: "2026-12-03T12:30:00Z", location: "禮堂", url: null,
    }), "https://hcca.tw"));
    expect(timed.searchParams.get("dates")).toBe("20261203T110000Z/20261203T123000Z");
    expect(timed.searchParams.get("location")).toBe("禮堂");
    expect(timed.searchParams.has("details")).toBe(false);
  });

  it("subscribes through a webcal address", () => {
    const url = new URL(googleSubscribeUrl("https://hcca.tw/api/agencies/calendar.ics"));
    expect(url.searchParams.get("cid")).toBe("webcal://hcca.tw/api/agencies/calendar.ics");
  });
});
