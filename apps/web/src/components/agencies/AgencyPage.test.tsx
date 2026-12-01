import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import AgencyPage from "./AgencyPage";
import type { AgencyPublicOut } from "@/lib/types";

const entry = (id: string, title: string, day: string, topic: string | null = null) => ({
  id, agency_id: "a1", kind: "event", title, occurred_on: day, end_on: null, starts_at: null, ends_at: null,
  time_slots: [], topic_id: topic, summary: null, body_md: null, outcome_md: null, link_url: null,
  reference_no: null, status: null,
});

describe("AgencyPage upcoming activities", () => {
  it("groups upcoming dates by activity and hides past ones", () => {
    const data = {
      agency: { slug: "executive", branch: "executive", name: "學生會", tagline: null, intro_md: null, mandate_md: null, contact_md: null },
      members: [], linked_records: [],
      topic_names: { t1: "聯合舞會", t2: "聯合舞會" },
      entries: [
        entry("e0", "去年的會議", "2000-01-01"),
        entry("e1", "門票販售", "2099-11-02", "t1"),
        entry("e2", "舞會一彩", "2099-12-06", "t1"),
        entry("e4", "舞會當天", "2099-12-24", "t2"),
        entry("e3", "期末校務會議", "2099-12-20"),
      ],
    } as unknown as AgencyPublicOut;
    render(<AgencyPage data={data} />);
    expect(screen.getByRole("heading", { name: "近期活動" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: "聯合舞會" })).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "聯合舞會" })).toBeInTheDocument();
    expect(screen.getByText("門票販售")).toBeInTheDocument();
    expect(screen.getByText("之後還有 2 個日程")).toBeInTheDocument();
    expect(screen.queryByText("舞會一彩")).not.toBeInTheDocument();
    expect(screen.queryByText("去年的會議")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "期末校務會議" })).toBeInTheDocument();
  });
});
