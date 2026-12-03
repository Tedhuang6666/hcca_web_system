"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { ExternalLink, Save } from "lucide-react";
import { toast } from "sonner";

import { Field, Select, TextArea, TextInput, Toggle } from "@/components/site/PublicSiteAdminFields";
import { agenciesApi, apiErrorMessage, projectsApi } from "@/lib/api";
import {
  BODY_LABEL,
  KIND_META,
  KIND_STATUSES,
  OUTCOME_LABEL,
  STATUS_LABEL,
  type AgencyEntryStatus,
} from "@/lib/agency-meta";
import type { AgencyCalendarTopicOut, AgencyEntryCreate, AgencyEntryOut, ProjectListItem } from "@/lib/types";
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
  const [timeSlots, setTimeSlots] = useState(() => {
    if (initial.time_slots?.length) {
      return initial.time_slots.map((slot) => ({
        start_time: slot.start_time.slice(0, 5),
        end_time: slot.end_time.slice(0, 5),
      }));
    }
    if (initial.starts_at && initial.ends_at) {
      return [{ start_time: taipeiTime(initial.starts_at), end_time: taipeiTime(initial.ends_at) }];
    }
    return [{ start_time: "09:00", end_time: "10:00" }];
  });
  const [form, setForm] = useState({
    title: initial.title,
    reference_no: initial.reference_no ?? "",
    status: (initial.status ?? "") as AgencyEntryStatus | "",
    summary: initial.summary ?? "",
    body_md: initial.body_md ?? "",
    outcome_md: initial.outcome_md ?? "",
    occurred_on: initial.occurred_on ?? "",
    end_on: initial.ends_at ? taipeiDate(new Date(initial.ends_at)) : initial.end_on ?? initial.occurred_on ?? "",
    timed: Boolean(initial.time_slots?.length || initial.starts_at),
    location: initial.location ?? "",
    topic_id: initial.topic_id ?? "",
    repeat_rule: (initial.repeat_rule ?? "") as NonNullable<AgencyEntryCreate["repeat_rule"]> | "",
    repeat_until: initial.repeat_until ?? "",
    link_url: initial.link_url ?? "",
    show_on_calendar: initial.show_on_calendar ?? false,
    show_in_ticker: initial.show_in_ticker ?? true,
    emphasis_audience: initial.emphasis_audience ?? (initial.kind === "session" ? "agency_members" : "none"),
    is_published: initial.is_published ?? false,
    sort_order: initial.sort_order ?? 0,
  });
  const [repeatDaily, setRepeatDaily] = useState(() => {
    if (!initial.time_slots?.length) return false;
    const endDate = initial.end_on
      ?? (initial.ends_at ? taipeiDate(new Date(initial.ends_at)) : initial.occurred_on);
    return Boolean(initial.occurred_on && endDate !== initial.occurred_on);
  });
  const [busy, setBusy] = useState(false);
  const [projects, setProjects] = useState<ProjectListItem[] | null>(null);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [adopting, setAdopting] = useState(false);
  const [adoptError, setAdoptError] = useState("");
  const compatibleProjects = projects?.filter((project) => !project.agency_id || project.agency_id === agencyId) ?? [];
  const statuses = KIND_STATUSES[initial.kind];

  const loadProjects = async () => {
    setAdoptError("");
    setLoadingProjects(true);
    try {
      setProjects(await projectsApi.list());
    } catch (cause) {
      setAdoptError(apiErrorMessage(cause, "無法載入活動"));
    } finally {
      setLoadingProjects(false);
    }
  };

  const adoptToProject = async () => {
    if (!entryId || !selectedProjectId) return;
    setAdopting(true);
    setAdoptError("");
    try {
      await projectsApi.adoptCalendarEntry(selectedProjectId, entryId);
      toast.success("日程已加入活動，時間與地點沿用原資料");
      onDone(initial as AgencyEntryOut);
    } catch (cause) {
      setAdoptError(apiErrorMessage(cause, "無法加入活動"));
    } finally {
      setAdopting(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const sameDay = !form.end_on || form.end_on === form.occurred_on;
    const dailySlots = sameDay || repeatDaily;
    const slots = form.timed
      ? dailySlots
        ? [...timeSlots].sort((a, b) => a.start_time.localeCompare(b.start_time))
        : timeSlots.slice(0, 1)
      : [];
    if (form.timed) {
      if (!form.occurred_on || !(form.end_on || form.occurred_on)
        || slots.length === 0 || slots.some((slot) => !slot.start_time || !slot.end_time)) {
        toast.error("請填寫日期與每個時段的開始、結束時間");
        return;
      }
      if (dailySlots) {
        const minutes = (value: string) => {
          const [hour, minute] = value.split(":").map(Number);
          return hour * 60 + minute;
        };
        for (let index = 0; index < slots.length; index += 1) {
          if (minutes(slots[index].end_time) <= minutes(slots[index].start_time)) {
            toast.error("每個時段的結束時間都必須晚於開始時間");
            return;
          }
          if (index > 0 && minutes(slots[index].start_time) < minutes(slots[index - 1].end_time)) {
            toast.error("時段不可重疊，請調整時間");
            return;
          }
        }
      }
    }
    const startTime = slots[0]?.start_time;
    const endTime = !sameDay && repeatDaily
      ? slots[slots.length - 1]?.end_time
      : slots[0]?.end_time;
    const start = form.timed && form.occurred_on && startTime
      ? new Date(`${form.occurred_on}T${startTime}:00+08:00`) : null;
    const endDate = form.end_on || form.occurred_on;
    const end = form.timed && endDate && endTime
      ? new Date(`${endDate}T${endTime}:00+08:00`) : null;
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
      time_slots: form.timed && dailySlots ? slots : [],
      location: nullable(form.location),
      topic_id: form.topic_id || null,
      ...(occurrence ? {} : { repeat_rule: form.repeat_rule || null, repeat_until: form.repeat_rule && form.repeat_until ? form.repeat_until : null }),
      link_url: nullable(form.link_url),
      show_on_calendar: form.show_on_calendar,
      show_in_ticker: form.show_in_ticker,
      emphasis_audience: form.emphasis_audience,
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
  const singleDay = !form.end_on || form.end_on === form.occurred_on;
  const updateSlot = (index: number, field: "start_time" | "end_time", value: string) => {
    setTimeSlots((current) => current.map((slot, slotIndex) =>
      slotIndex === index ? { ...slot, [field]: value } : slot));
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
          {form.timed && !singleDay && <Toggle label="每天相同時段" checked={repeatDaily} onChange={setRepeatDaily} />}
          {form.timed && !singleDay && !repeatDaily && <>
            <Field label="開始時間"><TextInput required type="time" value={timeSlots[0]?.start_time ?? ""} onChange={(e) => updateSlot(0, "start_time", e.target.value)} /></Field>
            <Field label="結束時間"><TextInput required type="time" value={timeSlots[0]?.end_time ?? ""} onChange={(e) => updateSlot(0, "end_time", e.target.value)} /></Field>
          </>}
        </div>
        <Toggle label="指定時間（台北時間）" checked={form.timed} onChange={(timed) => setForm({ ...form, timed, end_on: form.end_on || form.occurred_on })} />
        {form.timed && (singleDay || repeatDaily) && (
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">時段（台北時間）</legend>
            {timeSlots.map((slot, index) => (
              <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
                <Field label={`${index + 1} 開始時間`}>
                  <TextInput required type="time" value={slot.start_time} onChange={(e) => updateSlot(index, "start_time", e.target.value)} />
                </Field>
                <Field label={`${index + 1} 結束時間`}>
                  <TextInput required type="time" value={slot.end_time} onChange={(e) => updateSlot(index, "end_time", e.target.value)} />
                </Field>
                {timeSlots.length > 1 && (
                  <button type="button" className="btn btn-secondary mb-0.5 min-h-11" aria-label={`移除第 ${index + 1} 個時段`}
                    onClick={() => setTimeSlots((current) => current.filter((_, slotIndex) => slotIndex !== index))}>
                    移除
                  </button>
                )}
              </div>
            ))}
            <button type="button" className="btn btn-secondary min-h-11" disabled={timeSlots.length >= 10}
              onClick={() => setTimeSlots((current) => [...current, { start_time: "", end_time: "" }])}>
              新增時段
            </button>
          </fieldset>
        )}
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
        {form.show_on_calendar && <Toggle label="顯示於首頁跑馬燈" checked={form.show_in_ticker} onChange={(show_in_ticker) => setForm({ ...form, show_in_ticker })} />}
      </div>
      {form.show_on_calendar && <>
        <Field label="醒目程度">
          <Select value={form.emphasis_audience} onChange={(e) => setForm({
            ...form,
            emphasis_audience: e.target.value as typeof form.emphasis_audience,
          })}>
            <option value="none">一般顯示（次要）</option>
            <option value="agency_members">所屬機關成員醒目</option>
            <option value="all">所有人醒目</option>
          </Select>
        </Field>
        <p className="text-sm text-[var(--muted)]">機關成員需登入，且目前在所屬機關或下屬單位任職。</p>
      </>}
      {form.show_on_calendar && !form.occurred_on && (
        <p className="text-sm text-[var(--warning)]">需要日期才會出現在行事曆</p>
      )}
      {entryId && initial.kind === "event" && form.occurred_on && !form.repeat_rule && (
        <section className="space-y-3 border-t border-[var(--border)] pt-3" aria-label="加入活動">
          <div>
            <h3 className="text-sm font-semibold">加入活動</h3>
            <p className="mt-1 text-sm text-[var(--text-muted)]">沿用這筆日程的日期、時間與地點。</p>
          </div>
          {projects === null ? (
            <button type="button" className="btn btn-secondary min-h-11" disabled={loadingProjects}
              onClick={() => void loadProjects()}>
              {loadingProjects ? "載入活動中…" : "選擇活動"}
            </button>
          ) : compatibleProjects.length === 0 ? (
            <div className="space-y-1">
              <p className="text-sm text-[var(--text-muted)]">沒有同機關的活動，或尚未建立活動。</p>
              <Link href="/projects" target="_blank" rel="noreferrer"
                className="text-sm font-medium text-[var(--primary-text)] underline underline-offset-2">
                開啟活動管理 <ExternalLink size={12} aria-hidden="true" className="ml-1 inline-block align-text-top" />
                <span className="sr-only">（另開分頁）</span>
              </Link>
            </div>
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <Field label="活動">
                <Select value={selectedProjectId} onChange={(event) => setSelectedProjectId(event.target.value)}>
                  <option value="">選擇活動</option>
                  {compatibleProjects.map((project) => (
                    <option key={project.id} value={project.id}>{project.title}</option>
                  ))}
                </Select>
              </Field>
              <button type="button" className="btn btn-secondary min-h-11"
                disabled={!selectedProjectId || adopting} onClick={() => void adoptToProject()}>
                {adopting ? "加入中…" : "加入活動"}
              </button>
            </div>
          )}
          {adoptError && <p role="alert" className="text-sm text-[var(--danger)]">{adoptError}</p>}
        </section>
      )}
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary" disabled={busy}><Save size={16} aria-hidden /> 儲存</button>
        <button type="button" className="btn btn-secondary" onClick={() => onDone(null)}>取消</button>
      </div>
    </form>
  );
}
