"use client";

import { useState, type FormEvent } from "react";
import { Save } from "lucide-react";
import { toast } from "sonner";

import { Field, Select, TextArea, TextInput, Toggle } from "@/components/site/PublicSiteAdminFields";
import { agenciesApi, apiErrorMessage } from "@/lib/api";
import {
  BODY_LABEL,
  KIND_META,
  KIND_STATUSES,
  OUTCOME_LABEL,
  STATUS_LABEL,
  type AgencyEntryStatus,
} from "@/lib/agency-meta";
import type { AgencyCalendarTopicOut, AgencyEntryCreate, AgencyEntryOut } from "@/lib/types";
import { taipeiDate, taipeiTime } from "@/lib/calendar";

const nullable = (value: string) => (value.trim() ? value : null);

export default function EntryForm({ agencyId, topics, occurrence, initial, entryId, onDone }: {
  agencyId: string;
  topics: AgencyCalendarTopicOut[];
  occurrence: string | null;
  initial: AgencyEntryCreate | AgencyEntryOut;
  entryId: string | null;
  onDone: (saved: AgencyEntryOut | null) => void;
}) {
  const [form, setForm] = useState({
    title: initial.title,
    reference_no: initial.reference_no ?? "",
    status: (initial.status ?? "") as AgencyEntryStatus | "",
    summary: initial.summary ?? "",
    body_md: initial.body_md ?? "",
    outcome_md: initial.outcome_md ?? "",
    occurred_on: initial.occurred_on ?? "",
    end_on: initial.ends_at ? taipeiDate(new Date(initial.ends_at)) : initial.end_on ?? initial.occurred_on ?? "",
    timed: Boolean(initial.starts_at),
    start_time: initial.starts_at ? taipeiTime(initial.starts_at) : "09:00",
    end_time: initial.ends_at ? taipeiTime(initial.ends_at) : "10:00",
    location: initial.location ?? "",
    topic_id: initial.topic_id ?? "",
    repeat_rule: (initial.repeat_rule ?? "") as NonNullable<AgencyEntryCreate["repeat_rule"]> | "",
    repeat_until: initial.repeat_until ?? "",
    link_url: initial.link_url ?? "",
    show_on_calendar: initial.show_on_calendar ?? false,
    is_published: initial.is_published ?? false,
    sort_order: initial.sort_order ?? 0,
  });
  const [busy, setBusy] = useState(false);
  const statuses = KIND_STATUSES[initial.kind];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const start = form.timed && form.occurred_on && form.start_time
      ? new Date(`${form.occurred_on}T${form.start_time}:00+08:00`) : null;
    const end = form.timed && form.end_on && form.end_time
      ? new Date(`${form.end_on}T${form.end_time}:00+08:00`) : null;
    if (form.timed && (!start || !end || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start)) {
      toast.error("結束時間必須晚於開始時間");
      return;
    }
    setBusy(true);
    const body = {
      title: form.title,
      reference_no: nullable(form.reference_no),
      status: form.status || null,
      summary: nullable(form.summary),
      body_md: nullable(form.body_md),
      outcome_md: nullable(form.outcome_md),
      occurred_on: form.occurred_on || null,
      end_on: form.end_on || null,
      starts_at: start?.toISOString() ?? null,
      ends_at: end?.toISOString() ?? null,
      location: nullable(form.location),
      topic_id: form.topic_id || null,
      ...(occurrence ? {} : { repeat_rule: form.repeat_rule || null, repeat_until: form.repeat_rule && form.repeat_until ? form.repeat_until : null }),
      link_url: nullable(form.link_url),
      show_on_calendar: form.show_on_calendar,
      is_published: form.is_published,
      sort_order: form.sort_order,
    };
    try {
      const saved = entryId && occurrence
        ? await agenciesApi.updateEntryOccurrence(agencyId, entryId, occurrence, body)
        : entryId
        ? await agenciesApi.updateEntry(agencyId, entryId, body)
        : await agenciesApi.createEntry(agencyId, { ...body, kind: initial.kind });
      toast.success("已儲存");
      onDone(saved);
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "儲存失敗"));
    } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-[var(--border)] p-3"
      aria-label={entryId ? "編輯項目" : `新增${KIND_META[initial.kind].label}`}>
      <div className="grid gap-3 md:grid-cols-[1fr_12rem]">
        <Field label="標題"><TextInput required maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
        <Field label="日期"><TextInput type="date" value={form.occurred_on} onChange={(e) => {
          const occurred_on = e.target.value;
          setForm((current) => ({ ...current, occurred_on, end_on: !current.end_on || current.end_on === current.occurred_on ? occurred_on : current.end_on }));
        }} /></Field>
      </div>
      {(initial.kind === "event" || form.show_on_calendar) && <>
        <Field label="活動主題"><Select value={form.topic_id} onChange={(e) => setForm({ ...form, topic_id: e.target.value })}>
          <option value="">不指定主題</option>
          {topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.name}</option>)}
        </Select></Field>
        {!occurrence && <div className="grid gap-3 md:grid-cols-2">
          <Field label="重複"><Select value={form.repeat_rule} onChange={(e) => setForm({ ...form, repeat_rule: e.target.value as typeof form.repeat_rule })}>
            <option value="">不重複</option><option value="monthly_date">每月同一日期</option><option value="monthly_weekday">每月相同週次與星期</option>
          </Select></Field>
          {form.repeat_rule && <Field label="重複至"><TextInput type="date" min={form.occurred_on || undefined} value={form.repeat_until} onChange={(e) => setForm({ ...form, repeat_until: e.target.value })} /></Field>}
        </div>}
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="結束日期"><TextInput type="date" min={form.occurred_on || undefined} value={form.end_on} onChange={(e) => setForm({ ...form, end_on: e.target.value })} /></Field>
          {form.timed && <>
            <Field label="開始時間"><TextInput required type="time" value={form.start_time} onChange={(e) => setForm({ ...form, start_time: e.target.value })} /></Field>
            <Field label="結束時間"><TextInput required type="time" value={form.end_time} onChange={(e) => setForm({ ...form, end_time: e.target.value })} /></Field>
          </>}
        </div>
        <Toggle label="指定時間（台北時間）" checked={form.timed} onChange={(timed) => setForm({ ...form, timed, end_on: form.end_on || form.occurred_on })} />
        <Field label="地點"><TextInput maxLength={500} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></Field>
      </>}
      {initial.kind !== "event" && <div className="grid gap-3 md:grid-cols-2">
        <Field label="案號／字號"><TextInput maxLength={60} value={form.reference_no} onChange={(e) => setForm({ ...form, reference_no: e.target.value })} /></Field>
        {statuses && (
          <Field label="狀態">
            <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as AgencyEntryStatus | "" })}>
              <option value="">（無）</option>
              {statuses.map((status) => <option key={status} value={status}>{STATUS_LABEL[status]}</option>)}
            </Select>
          </Field>
        )}
      </div>}
      <Field label="摘要"><TextInput value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} /></Field>
      {initial.kind === "event" ? (
        <details open={Boolean(initial.reference_no || initial.body_md || initial.link_url)}>
          <summary className="cursor-pointer text-sm text-[var(--primary-text)]">更多內容與連結</summary>
          <div className="mt-3 space-y-3">
            <Field label="案號／字號"><TextInput maxLength={60} value={form.reference_no} onChange={(e) => setForm({ ...form, reference_no: e.target.value })} /></Field>
            <Field label="內容（Markdown）"><TextArea value={form.body_md} onChange={(e) => setForm({ ...form, body_md: e.target.value })} /></Field>
            <Field label="附件或 Google 雲端連結"><TextInput type="url" maxLength={500} value={form.link_url} placeholder="https://docs.google.com/…" onChange={(e) => setForm({ ...form, link_url: e.target.value })} /></Field>
          </div>
        </details>
      ) : <Field label={`${BODY_LABEL[initial.kind] ?? "內容"}（Markdown）`}>
        <TextArea value={form.body_md} onChange={(e) => setForm({ ...form, body_md: e.target.value })} />
      </Field>}
      {OUTCOME_LABEL[initial.kind] && (
        <Field label={`${OUTCOME_LABEL[initial.kind]}（Markdown）`}>
          <TextArea value={form.outcome_md} onChange={(e) => setForm({ ...form, outcome_md: e.target.value })} />
        </Field>
      )}
      {initial.kind !== "event" && <Field label="附件或 Google 雲端連結">
        <TextInput type="url" maxLength={500} value={form.link_url} placeholder="https://docs.google.com/…"
          onChange={(e) => setForm({ ...form, link_url: e.target.value })} />
      </Field>}
      <div className="flex flex-wrap items-center gap-x-6">
        <Toggle label="公開" checked={form.is_published} onChange={(is_published) => setForm({ ...form, is_published })} />
        <Toggle label="顯示於首頁行事曆" checked={form.show_on_calendar} onChange={(show_on_calendar) => setForm({ ...form, show_on_calendar })} />
      </div>
      {form.show_on_calendar && !form.occurred_on && (
        <p className="text-sm text-[var(--warning)]">需要日期才會出現在行事曆</p>
      )}
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary" disabled={busy}><Save size={16} aria-hidden /> 儲存</button>
        <button type="button" className="btn btn-secondary" onClick={() => onDone(null)}>取消</button>
      </div>
    </form>
  );
}
