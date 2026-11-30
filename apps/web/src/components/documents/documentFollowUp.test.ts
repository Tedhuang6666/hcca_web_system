import { describe, expect, it } from "vitest";
import { buildDocumentEmailDraft, documentCalendarInitial, isMeetingDocument } from "./documentFollowUp";

const meeting = {
  title: "會議通知",
  subject: "第 1 次幹部會議",
  serial_number: "嶺班議字第1150000001號",
  doc_description: "議程：<一>主席報告",
  action_required: null,
  meeting_time: "2026-09-03T04:15:00Z",
  meeting_location: "輔導室二樓會議室",
  meeting_chairperson: "主席",
  meeting_purpose: null,
};

describe("documentFollowUp", () => {
  it("turns a meeting notice into an escaped email draft without preset recipients", () => {
    const draft = buildDocumentEmailDraft(meeting, "https://example.test/documents/d1");
    expect(isMeetingDocument(meeting)).toBe(true);
    expect(draft.subject).toBe("【會議通知】第 1 次幹部會議");
    expect(draft.card_rows).toContainEqual({ label: "開會時間", value: expect.stringContaining("2026-09-03") });
    expect(draft.card_rows).toContainEqual({ label: "開會時間", value: expect.stringContaining("12:15") });
    expect(draft.body).toContain("&lt;一&gt;");
    expect(draft.cta_url).toBe("https://example.test/documents/d1");
    expect(draft.recipients?.user_ids).toEqual([]);
  });

  it("prefills an unpublished one-hour calendar entry in Taipei time", () => {
    const entry = documentCalendarInitial(meeting, "https://example.test/documents/d1");
    expect(entry).toMatchObject({
      kind: "event",
      title: "第 1 次幹部會議",
      occurred_on: "2026-09-03",
      starts_at: "2026-09-03T04:15:00.000Z",
      ends_at: "2026-09-03T05:15:00.000Z",
      location: "輔導室二樓會議室",
      is_published: false,
    });
  });

  it("labels ordinary documents as document notices", () => {
    const draft = buildDocumentEmailDraft(
      { ...meeting, meeting_time: null, meeting_location: null },
      "https://example.test/documents/d1",
    );
    expect(draft.subject.startsWith("【公文通知】")).toBe(true);
  });
});

describe("buildEntryEmailDraft", () => {
  it("lists a timed event and links back to its detail page", async () => {
    const { buildEntryEmailDraft } = await import("./documentFollowUp");
    const draft = buildEntryEmailDraft({
      title: "迎新<晚會>",
      summary: "請準時",
      occurred_on: "2026-11-08",
      end_on: "2026-11-08",
      starts_at: "2026-11-08T09:00:00Z",
      location: "活動中心",
      link_url: "https://example.test/e",
    });
    expect(draft.subject).toBe("【活動通知】迎新<晚會>");
    expect(draft.card_rows).toEqual([
      { label: "時間", value: expect.stringContaining("17:00") },
      { label: "地點", value: "活動中心" },
    ]);
    expect(draft.cta_url).toBe("https://example.test/e");
  });

  it("falls back to the date range for all-day events", async () => {
    const { buildEntryEmailDraft } = await import("./documentFollowUp");
    const draft = buildEntryEmailDraft({
      title: "段考", summary: null, occurred_on: "2026-12-01", end_on: "2026-12-03",
      starts_at: null, location: null, link_url: null,
    });
    expect(draft.card_rows).toEqual([{ label: "時間", value: "2026-12-01 至 2026-12-03" }]);
    expect(draft.cta_label).toBe("");
  });
});
