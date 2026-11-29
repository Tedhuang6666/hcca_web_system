"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Field, TextArea, TextInput, Toggle } from "@/components/site/PublicSiteAdminFields";
import { agenciesApi, apiErrorMessage } from "@/lib/api";
import { taipeiDate, taipeiTime } from "@/lib/calendar";
import { apiUrl } from "@/lib/config";
import type { CalendarEventOut } from "@/lib/types";

export default function GoogleCalendarEditor({ agencyId, event, onClose, onSaved }: {
  agencyId: string; event: CalendarEventOut; onClose: () => void; onSaved: () => void;
}) {
  const [status, setStatus] = useState<{ connected: boolean; email: string | null } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [etag, setEtag] = useState("");
  const [form, setForm] = useState({
    title: event.title, date: event.date,
    endDate: event.ends_at ? taipeiDate(new Date(event.ends_at)) : event.end_date ?? event.date,
    timed: Boolean(event.starts_at), startTime: event.starts_at ? taipeiTime(event.starts_at) : "09:00",
    endTime: event.ends_at ? taipeiTime(event.ends_at) : "10:00",
    location: event.location ?? "", summary: event.summary ?? "",
  });
  useEffect(() => {
    let active = true;
    agenciesApi.googleCalendarStatus().then((value) => { if (active) setStatus(value); })
      .catch((cause) => { if (active) setError(apiErrorMessage(cause, "無法查詢 Google 日曆連結")); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!status?.connected || !event.google_uid || !event.google_original_start) return;
    let active = true;
    agenciesApi.readGoogleCalendarEvent(agencyId, { uid: event.google_uid, original_start: event.google_original_start, current_date: event.date })
      .then((latest) => {
        if (!active) return;
        setEtag(latest.etag);
        setForm({ title: latest.title, date: latest.date,
          endDate: latest.ends_at ? taipeiDate(new Date(latest.ends_at)) : latest.end_date ?? latest.date,
          timed: Boolean(latest.starts_at), startTime: latest.starts_at ? taipeiTime(latest.starts_at) : "09:00",
          endTime: latest.ends_at ? taipeiTime(latest.ends_at) : "10:00",
          location: latest.location ?? "", summary: latest.summary ?? "" });
      }).catch((cause) => { if (active) setError(apiErrorMessage(cause, "無法取得 Google 日程")); });
    return () => { active = false; };
  }, [agencyId, event.date, event.google_original_start, event.google_uid, status?.connected]);
  const save = async (submit: React.FormEvent) => {
    submit.preventDefault(); setError("");
    const start = form.timed ? new Date(`${form.date}T${form.startTime}:00+08:00`) : null;
    const end = form.timed ? new Date(`${form.endDate}T${form.endTime}:00+08:00`) : null;
    if ((form.timed && (!start || !end || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start)) || (!form.timed && form.endDate < form.date)) {
      setError("結束時間必須晚於開始時間。"); return;
    }
    if (!event.google_uid || !event.google_original_start) {
      setError("無法辨識這筆 Google 日程，請重新整理後再試。"); return;
    }
    setBusy(true);
    try {
      await agenciesApi.updateGoogleCalendarEvent(agencyId, {
        uid: event.google_uid, original_start: event.google_original_start, current_date: event.date, etag,
        title: form.title.trim(), date: form.date, end_date: form.endDate,
        starts_at: start?.toISOString() ?? null, ends_at: end?.toISOString() ?? null,
        location: form.location.trim() || null, summary: form.summary.trim() || null,
      });
      toast.success("已儲存至 Google；公開日曆可能稍後更新。");
      onSaved();
    } catch (cause) { setError(apiErrorMessage(cause, "無法儲存 Google 日程")); }
    finally { setBusy(false); }
  };
  const disconnect = async () => {
    setBusy(true); setError("");
    try {
      await agenciesApi.disconnectGoogleCalendar();
      setStatus({ connected: false, email: null });
    } catch (cause) { setError(apiErrorMessage(cause, "無法解除 Google 日曆連結")); }
    finally { setBusy(false); }
  };
  return <section className="space-y-3 rounded-lg border border-[var(--border)] p-3" aria-label="Google 日程編輯">
    <h3 className="font-semibold">編輯 Google 日程</h3>
    {!status && !error && <p role="status">載入 Google 日曆連結…</p>}
    {status && !status.connected && <div className="space-y-2 text-sm"><p>Google 會要求讀取及編輯此帳號可存取的日曆活動；本系統只會編輯所選機關連結的日曆。</p><a className="text-[var(--primary-text)] underline" href={apiUrl("/agencies/google-calendar/authorize")} onClick={() => { try { sessionStorage.setItem("agency-calendar-active", agencyId); } catch { /* Selection is optional. */ } }}>連結有編輯權限的 Google 帳號</a></div>}
    {status?.connected && <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-[var(--text-muted)]">{status.email ?? "已連結 Google 帳號"}；此操作只修改選取的這次日程。</p><button type="button" className="text-sm text-[var(--primary-text)] underline" disabled={busy} onClick={() => void disconnect()}>解除連結</button></div>}
    {status?.connected && (!event.google_uid || !event.google_original_start) && <p role="alert" className="text-sm text-[var(--danger)]">無法辨識這筆 Google 日程，請重新整理後再試。</p>}
    {status?.connected && event.google_uid && event.google_original_start && !etag && !error && <p role="status">載入 Google 日程…</p>}
    {status?.connected && etag && <form onSubmit={save} className="space-y-3" aria-label="編輯 Google 日程">
      <Field label="標題"><TextInput required maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="開始日期"><TextInput required type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value, endDate: form.endDate === form.date ? e.target.value : form.endDate })} /></Field>
        <Field label="結束日期"><TextInput required type="date" min={form.date} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></Field>
        {form.timed && <><Field label="開始時間"><TextInput required type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} /></Field><Field label="結束時間"><TextInput required type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} /></Field></>}
      </div>
      <Toggle label="指定時間（台北時間）" checked={form.timed} onChange={(timed) => setForm({ ...form, timed })} />
      <Field label="地點"><TextInput value={form.location} maxLength={500} onChange={(e) => setForm({ ...form, location: e.target.value })} /></Field>
      <Field label="說明"><TextArea value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} /></Field>
      <div className="flex gap-2"><button type="submit" className="btn btn-primary" disabled={busy}>儲存至 Google</button><button type="button" className="btn btn-secondary" onClick={onClose}>取消</button></div>
    </form>}
    {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    {(!status?.connected || !etag) && <button type="button" className="btn btn-secondary" onClick={onClose}>關閉</button>}
  </section>;
}
