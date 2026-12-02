import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import ActivityPage from "./ActivityPage";
import AgencyPage from "./AgencyPage";
import type { AgencyActivityOut, AgencyPublicOut } from "@/lib/types";

const entry = (id: string, title: string, day: string, topic: string | null = null) => ({
  id, agency_id: "a1", kind: "event", title, occurred_on: day, end_on: null, starts_at: null, ends_at: null,
  time_slots: [], topic_id: topic, summary: null, body_md: null, outcome_md: null, link_url: null,
  reference_no: null, status: null, location: null,
});

const activity = (id: string, title: string, overrides: Record<string, unknown> = {}) => ({
  id, title, project_type: "sale", status: "active", starts_on: "2099-11-01", ends_on: "2099-12-24",
  next_on: "2099-12-06", next_title: "門票販售", next_starts_at: null, upcoming_count: 3, total_count: 4,
  ...overrides,
});

describe("AgencyPage", () => {
  it("lists activities apart from the agency's own upcoming schedule", () => {
    const data = {
      agency: { slug: "executive", branch: "executive", name: "學生會", tagline: null, intro_md: null, mandate_md: null, contact_md: null },
      members: [], linked_records: [],
      topic_names: { t1: "議會行程" },
      activities: [
        activity("p1", "聯合舞會"),
        activity("p2", "奶蛙搗蛋祭", { status: "completed", next_on: null, next_title: null, upcoming_count: 0, starts_on: "2000-10-01", ends_on: "2000-10-31" }),
      ],
      entries: [
        entry("e0", "去年的會議", "2000-01-01"),
        entry("e1", "第三次常會", "2099-12-09", "t1"),
      ],
    } as unknown as AgencyPublicOut;
    render(<AgencyPage data={data} />);

    const activities = screen.getByRole("region", { name: "活動" });
    expect(within(activities).getByRole("link", { name: /聯合舞會/ })).toHaveAttribute("href", "/agencies/executive/activities/p1");
    expect(within(activities).getByText("下一個：門票販售，之後還有 2 個日程")).toBeInTheDocument();
    expect(within(activities).getByRole("heading", { name: "已結束" })).toBeInTheDocument();
    expect(within(activities).getByRole("link", { name: /奶蛙搗蛋祭/ })).toBeInTheDocument();

    const schedule = screen.getByRole("region", { name: "重要日程" });
    expect(within(schedule).getByText("第三次常會")).toBeInTheDocument();
    expect(within(schedule).getByText("議會行程")).toBeInTheDocument();
    expect(screen.queryByText("去年的會議")).not.toBeInTheDocument();
    // 只有兩個區塊時不需要目錄
    expect(screen.queryByRole("navigation", { name: "本頁內容" })).not.toBeInTheDocument();
  });
});

describe("ActivityPage", () => {
  it("marks past dates and the next one", () => {
    const data = {
      agency: { slug: "executive", branch: "executive", name: "學生會", tagline: null },
      activity: activity("p1", "聯合舞會", { next_on: "2099-12-06" }),
      description: "跨校聯合舞會",
      location: "體育館",
      entries: [entry("e2", "舞會當天", "2099-12-24"), entry("e1", "門票販售", "2099-12-06"), entry("e0", "場地勘查", "2000-11-01")],
    } as unknown as AgencyActivityOut;
    render(<ActivityPage data={data} />);

    expect(screen.getByRole("heading", { level: 1, name: "聯合舞會" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "學生會" })).toHaveAttribute("href", "/agencies/executive");
    expect(screen.getByText("跨校聯合舞會")).toBeInTheDocument();
    const rows = within(screen.getByRole("region", { name: "日程" })).getAllByRole("listitem", { hidden: true });
    expect(rows.map((row) => row.querySelector(".agency-schedule-title")?.textContent)).toEqual(["場地勘查", "門票販售", "舞會當天"]);
    expect(rows[0]).toHaveAttribute("data-state", "past");
    expect(rows[1]).toHaveAttribute("data-state", "next");
    expect(within(rows[1]).getByText("下一個")).toBeInTheDocument();
  });
});
