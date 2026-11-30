import type { AgencyEntryCreate, AgencyEntryOut, DocumentOut, EmailMessageCreate } from "@/lib/types";
import { taipeiDate, taipeiTime } from "@/lib/calendar";
import { clip, emailDraft, escapeHtml } from "@/lib/email-drafts";

type FollowUpDocument = Pick<
  DocumentOut,
  "title" | "subject" | "serial_number" | "doc_description" | "action_required"
  | "meeting_time" | "meeting_location" | "meeting_chairperson" | "meeting_purpose"
>;

export function meetingTimeLabel(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  const weekday = new Intl.DateTimeFormat("zh-TW", { weekday: "short", timeZone: "Asia/Taipei" }).format(date);
  return `${taipeiDate(date)}（${weekday}）${taipeiTime(value)}`;
}

export function isMeetingDocument(doc: FollowUpDocument): boolean {
  return Boolean(doc.meeting_time || doc.meeting_location);
}

/** 公文轉寄信草稿：主旨與會議資訊帶入，收件人在寄信頁選擇。 */
export function buildDocumentEmailDraft(doc: FollowUpDocument, documentUrl: string): EmailMessageCreate {
  const heading = doc.meeting_purpose || doc.subject || doc.title;
  const rows = [
    ["發文字號", doc.serial_number],
    ["開會時間", meetingTimeLabel(doc.meeting_time)],
    ["開會地點", doc.meeting_location],
    ["主持人", doc.meeting_chairperson],
  ].flatMap(([label, value]) => value ? [{ label: label as string, value: clip(String(value), 200) }] : []);
  const paragraphs = [doc.subject, doc.doc_description, doc.action_required]
    .filter((value): value is string => Boolean(value?.trim()))
    .map(value => `<p>${escapeHtml(value).replace(/\n/g, "<br>")}</p>`);
  const subjectPrefix = isMeetingDocument(doc) ? "會議通知" : "公文通知";
  return emailDraft({
    subject: clip(`【${subjectPrefix}】${heading}`, 255),
    heading: clip(heading, 200),
    body: ["<p>{{ 姓名 }} 您好：</p>", ...paragraphs].join(""),
    card_rows: rows,
    cta_label: "查看公文",
    cta_url: documentUrl,
  });
}

/** 開會通知轉行事曆項目的預填值；開會時間預設一小時。 */
export function documentCalendarInitial(doc: FollowUpDocument, documentUrl: string): AgencyEntryCreate {
  const start = doc.meeting_time ? new Date(doc.meeting_time) : null;
  const valid = start && Number.isFinite(start.getTime()) ? start : null;
  const end = valid ? new Date(valid.getTime() + 60 * 60 * 1000) : null;
  return {
    kind: "event",
    title: clip(doc.meeting_purpose || doc.subject || doc.title, 200),
    reference_no: doc.serial_number ? clip(doc.serial_number, 60) : null,
    summary: doc.subject ?? null,
    occurred_on: valid ? taipeiDate(valid) : null,
    end_on: valid ? taipeiDate(valid) : null,
    starts_at: valid?.toISOString() ?? null,
    ends_at: end?.toISOString() ?? null,
    location: doc.meeting_location ? clip(doc.meeting_location, 500) : null,
    link_url: documentUrl,
    show_on_calendar: true,
    show_in_ticker: false,
    emphasis_audience: "none",
    is_published: false,
    sort_order: 0,
  };
}

/** 行事曆項目轉活動提醒信；時間沿用項目的開始時間，否則只列日期。 */
export function buildEntryEmailDraft(
  entry: Pick<AgencyEntryOut, "title" | "summary" | "occurred_on" | "end_on" | "starts_at" | "location" | "link_url">,
): EmailMessageCreate {
  const date = entry.starts_at
    ? meetingTimeLabel(entry.starts_at)
    : [entry.occurred_on, entry.end_on && entry.end_on !== entry.occurred_on ? entry.end_on : null]
      .filter(Boolean).join(" 至 ");
  const rows = [["時間", date], ["地點", entry.location]]
    .flatMap(([label, value]) => value ? [{ label: label as string, value: clip(String(value), 200) }] : []);
  return emailDraft({
    subject: clip(`【活動通知】${entry.title}`, 255),
    heading: clip(entry.title, 200),
    body: [
      "<p>{{ 姓名 }} 您好：</p>",
      ...(entry.summary?.trim() ? [`<p>${escapeHtml(entry.summary).replace(/\n/g, "<br>")}</p>`] : []),
    ].join(""),
    card_rows: rows,
    cta_label: entry.link_url ? "查看詳情" : "",
    cta_url: entry.link_url ?? "",
  });
}
