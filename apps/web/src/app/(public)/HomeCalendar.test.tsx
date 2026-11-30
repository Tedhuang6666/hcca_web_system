import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CalendarEventOut } from "@/lib/types";

import HomeCalendar from "./HomeCalendar";

const calendarAudience = vi.hoisted(() => vi.fn(() => Promise.resolve([] as string[])));
vi.mock("@/lib/api", () => ({ agenciesApi: { calendarAudience } }));

function event(overrides: Partial<CalendarEventOut>): CalendarEventOut {
  return {
    id: "agency:1", source: "agency", date: "2026-12-07", end_date: null, starts_at: null,
    ends_at: null, title: "第 4 次常會", summary: null, location: null,
    url: "/agencies/council#session", source_name: "學生議會", branch: "legislative",
    time_slots: [], show_in_ticker: true, emphasis_audience: "none", ...overrides,
  };
}

describe("HomeCalendar", () => {
  beforeEach(() => { calendarAudience.mockResolvedValue([]); });

  it("lists the month's events with Google Calendar actions and switches months", () => {
    render(
      <HomeCalendar
        firstMonth="2026-12"
        events={[
          event({}),
          event({ id: "google:1", source: "google", date: "2026-12-03", title: "說明會", url: null,
            starts_at: "2026-12-03T11:00:00Z", ends_at: "2026-12-03T12:00:00Z", location: "禮堂" }),
          event({ id: "agency:2", date: "2027-01-15", title: "期末大會" }),
        ]}
      />,
    );

    expect(screen.getByRole("heading", { name: "重要日程" })).toBeInTheDocument();
    const subscribe = screen.getByRole("link", { name: "訂閱到 Google 日曆" });
    expect(new URL(subscribe.getAttribute("href") ?? "").searchParams.get("cid")).toMatch(
      /^webcal:\/\/.+\/agencies\/calendar\.ics$/,
    );

    const list = screen.getByRole("list");
    expect(within(list).getByRole("link", { name: "第 4 次常會" })).toHaveAttribute("href", "/agencies/council#session");
    expect(within(list).getByText("說明會")).toBeInTheDocument();
    expect(within(list).getByText("禮堂")).toBeInTheDocument();
    // 來自 Google 日曆的活動不再提供「加到 Google 日曆」
    expect(within(list).getAllByRole("link", { name: "加到 Google 日曆" })).toHaveLength(1);
    expect(screen.queryByText("期末大會")).toBeNull();

    expect(screen.getByRole("button", { name: "上個月" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "下個月" }));
    expect(screen.getByText("2027 年 1 月")).toBeInTheDocument();
    expect(screen.getAllByText("期末大會").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "下個月" }));
    expect(screen.getByText("這個月沒有排定的日程")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "下個月" })).toBeDisabled();
  });

  it("shows a load failure instead of an empty calendar when the API fails", () => {
    render(<HomeCalendar firstMonth="2026-12" events={null} />);
    expect(screen.getByText("無法取得行事曆")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("renders a multi-day event as a continuous bar and shows its full range", () => {
    const { container } = render(<HomeCalendar firstMonth="2026-12" events={[
      event({ id: "range", date: "2026-12-07", end_date: "2026-12-09", title: "跨日活動" }),
    ]} />);

    const bar = container.querySelector(".campus-calendar-span");
    expect(bar).toHaveTextContent("跨日活動");
    expect(bar?.parentElement).toHaveAttribute("colspan", "3");
    expect(screen.getByText("12/07–12/09")).toBeInTheDocument();
  });

  it("emphasizes an agency event only for signed-in members of that agency", async () => {
    calendarAudience.mockResolvedValue(["agency-member"]);
    render(<HomeCalendar firstMonth="2026-12" events={[
      event({ id: "member-event", title: "議會會議", agency_id: "agency-member", emphasis_audience: "agency_members" }),
      event({ id: "other-event", title: "其他機關會議", agency_id: "agency-other", emphasis_audience: "agency_members" }),
    ]} />);

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "議會會議" }).closest("li")).toHaveAttribute("data-prominence", "primary");
    });
    const primary = screen.getByRole("link", { name: "議會會議" }).closest("li");
    const secondary = screen.getByRole("link", { name: "其他機關會議" }).closest("li");
    expect(primary).toHaveAttribute("data-prominence", "primary");
    expect(within(primary!).getByText("重點")).toBeInTheDocument();
    expect(secondary).toHaveAttribute("data-prominence", "secondary");
    expect(within(secondary!).queryByText("重點")).not.toBeInTheDocument();
  });
});
