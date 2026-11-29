"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, Lock, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Field, Select, TextArea, TextInput, Toggle } from "@/components/site/PublicSiteAdminFields";
import { confirmAction } from "@/components/ui/ConfirmDialog";
import { usePermissions } from "@/hooks/usePermissions";
import { agenciesApi, apiErrorMessage, orgsApi } from "@/lib/api";
import {
  BODY_LABEL,
  BRANCH_KINDS,
  BRANCH_META,
  BRANCH_ORDER,
  KIND_META,
  KIND_STATUSES,
  OUTCOME_LABEL,
  STATUS_LABEL,
  formatTwDate,
  type AgencyEntryKind,
  type AgencyEntryStatus,
} from "@/lib/agency-meta";
import type { AgencyBranch, AgencyCalendarTopicOut, AgencyEntryCreate, AgencyEntryOut, AgencyManageOut, CalendarEventOut } from "@/lib/types";
import { monthGrid, shiftMonth, taipeiDate, taipeiTime } from "@/lib/calendar";
import { apiUrl } from "@/lib/config";
import { calendarOccurrences, entryAtOccurrence } from "@/lib/agency-calendar";
import CalendarTopics from "./CalendarTopics";
import SurveyCalendarEditor from "./SurveyCalendarEditor";
import GoogleCalendarEditor from "./GoogleCalendarEditor";

type OrgOption = { id: string; name: string; parent_id?: string | null };

const nullable = (value: string) => (value.trim() ? value : null);

function emptyEntry(kind: AgencyEntryKind): AgencyEntryCreate {
  return {
    kind, title: "", reference_no: null, status: null, summary: null, body_md: null,
    outcome_md: null, occurred_on: null, link_url: null, show_on_calendar: kind === "event",
    is_published: false, sort_order: 0,
  };
}

export default function AgencyAdminPage() {
  const { canAny, isReady } = usePermissions();
  const allowed = canAny("agency:manage", "site:manage");
  const [agencies, setAgencies] = useState<AgencyManageOut[]>([]);
  const [activeId, setActiveId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [orgs, setOrgs] = useState<OrgOption[]>([]);
  const [orgError, setOrgError] = useState("");
  const [orgLoading, setOrgLoading] = useState(true);
  const active = agencies.find((agency) => agency.id === activeId) ?? null;
  const isSiteAdmin = canAny("site:manage");

  const load = useCallback(async (selectId?: string) => {
    setLoading(true); setError("");
    try {
      const rows = await agenciesApi.manageable();
      setAgencies(rows);
      let restored = "";
      try { restored = sessionStorage.getItem("agency-calendar-active") ?? ""; sessionStorage.removeItem("agency-calendar-active"); } catch { /* Selection is optional. */ }
      setActiveId((current) => selectId ?? (rows.some((row) => row.id === current) ? current : rows.some((row) => row.id === restored) ? restored : rows[0]?.id ?? ""));
    } catch (cause) {
      setError(apiErrorMessage(cause, "無法載入機關專頁"));
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { if (isReady && allowed) void load(); }, [isReady, allowed, load]);
  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get("google_calendar");
    if (!result) return;
    if (result === "connected") toast.success("已連結 Google 日曆");
    else toast.error("無法連結 Google 日曆，請重新授權。");
    url.searchParams.delete("google_calendar");
    window.history.replaceState(window.history.state, "", url);
  }, []);
  useEffect(() => {
    if (!isReady || !allowed) return;
    orgsApi.list({ active_only: true }).then((rows) => setOrgs(rows.map(({ id, name, parent_id }) => ({ id, name, parent_id }))))
      .catch(() => setOrgError("無法載入組織架構，請重新整理頁面。"))
      .finally(() => setOrgLoading(false));
  }, [isReady, allowed]);

  if (isReady && !allowed) {
    return (
      <div className="mx-auto max-w-3xl p-6">
        <section className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-8 text-center">
          <Lock className="mx-auto mb-3 text-[var(--danger)]" size={32} aria-hidden />
          <h1 className="text-xl font-semibold text-[var(--text-primary)]">需要組織頁面與行事曆維護權限</h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            請由組織管理員在該組織的職位權限中指派此權限。
          </p>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl p-4 md:p-6">
      <header className="mb-4">
        <h1 className="text-2xl font-bold text-[var(--text-primary)]">組織頁面與行事曆</h1>
      </header>
      {error && (
        <p role="alert" className="mb-4 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-4 py-3 text-sm text-[var(--danger)]">
          {error} <button type="button" className="underline" onClick={() => void load()}>重試</button>
        </p>
      )}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[16rem_1fr]">
        <aside className="space-y-3">
          {loading && agencies.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]" role="status">載入中…</p>
          ) : agencies.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">沒有可維護的機關</p>
          ) : (
            <nav className="space-y-1" aria-label="機關">
              {agencies.map((agency) => (
                <button
                  key={agency.id}
                  type="button"
                  onClick={() => setActiveId(agency.id)}
                  aria-current={agency.id === activeId ? "page" : undefined}
                  className={`flex w-full flex-col rounded-lg border bg-[var(--bg-surface)] px-3 py-2 text-left ${
                    agency.id === activeId ? "border-[var(--primary)]" : "border-[var(--border)]"
                  }`}
                >
                  <span className="text-xs text-[var(--text-muted)]">
                    {BRANCH_META[agency.branch].label}{agency.is_published ? "" : "・未發布"}
                  </span>
                  <span className="font-medium text-[var(--text-primary)]">{agency.name}</span>
                </button>
              ))}
            </nav>
          )}
          {isSiteAdmin && <CreateAgencyForm orgs={orgs} onCreated={(id) => void load(id)} />}
        </aside>
        <main className="min-w-0 space-y-4">
          {active && (
            <>
              <EntriesPanel key={`entries-${active.id}`} agency={active} canManageSurveys={canAny("survey:manage")} />
              <OrganizationTree agency={active} orgs={orgs} error={orgError} loading={orgLoading} />
              <ProfileForm key={active.id} agency={active} orgs={orgs} onSaved={() => void load(active.id)} onDeleted={() => void load()} />
            </>
          )}
        </main>
      </div>
    </div>
  );
}

function OrganizationTree({ agency, orgs, error, loading }: { agency: AgencyManageOut; orgs: OrgOption[]; error: string; loading: boolean }) {
  const root = orgs.find((org) => org.id === agency.org_id);
  const renderChildren = (parentId: string, visited: Set<string>): React.ReactNode => {
    const children = orgs.filter((org) => org.parent_id === parentId && !visited.has(org.id));
    if (!children.length) return null;
    return <ul className="ml-4 border-l border-[var(--border)] pl-4">{children.map((org) => (
      <li key={org.id} className="py-1"><Link className="text-[var(--primary-text)] underline" href={`/orgs/${org.id}`}>{org.name}</Link>{renderChildren(org.id, new Set([...visited, org.id]))}</li>
    ))}</ul>;
  };
  return <section className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-4" aria-label="組織架構">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">組織架構</h2><Link className="text-sm text-[var(--primary-text)] underline" href="/orgs">管理組織</Link></div>
    {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : root ? <div><Link className="text-[var(--primary-text)] underline" href={`/orgs/${root.id}`}>{root.name}</Link>{renderChildren(root.id, new Set([root.id]))}</div> : <p className="text-sm text-[var(--text-muted)]">{loading ? "載入組織架構中…" : agency.org_id ? "維護組織不存在或已停用" : "尚未指定維護組織"}</p>}
  </section>;
}

function CreateAgencyForm({ orgs, onCreated }: { orgs: OrgOption[]; onCreated: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: "", slug: "", branch: "executive" as AgencyBranch, org_id: "" });

  if (!open) {
    return (
      <button type="button" className="btn btn-secondary w-full" onClick={() => setOpen(true)}>
        <Plus size={16} aria-hidden /> 新增機關
      </button>
    );
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const created = await agenciesApi.create({
        name: form.name, slug: form.slug, branch: form.branch, org_id: form.org_id || null,
        tagline: null, intro_md: "", sort_order: BRANCH_ORDER.indexOf(form.branch),
      });
      toast.success("已建立機關專頁");
      setOpen(false);
      setForm({ name: "", slug: "", branch: "executive", org_id: "" });
      onCreated(created.id);
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "建立失敗"));
    } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-3">
      <Field label="類型">
        <Select value={form.branch} onChange={(e) => setForm({ ...form, branch: e.target.value as AgencyBranch })}>
          {BRANCH_ORDER.map((branch) => <option key={branch} value={branch}>{BRANCH_META[branch].label}・{BRANCH_META[branch].role}</option>)}
        </Select>
      </Field>
      <Field label="名稱">
        <TextInput required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </Field>
      <Field label="網址代稱">
        <TextInput required pattern="[a-z0-9][a-z0-9\-]*" maxLength={40} value={form.slug} placeholder="council"
          onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase() })} />
      </Field>
      <OrgSelect orgs={orgs} value={form.org_id} onChange={(org_id) => setForm({ ...form, org_id })} />
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary" disabled={busy}>建立</button>
        <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)}>取消</button>
      </div>
    </form>
  );
}

function OrgSelect({ orgs, value, onChange }: { orgs: OrgOption[]; value: string; onChange: (value: string) => void }) {
  return (
    <Field label="維護組織">
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">（未指定，僅網站管理員可維護）</option>
        {orgs.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
      </Select>
    </Field>
  );
}

function ProfileForm({ agency, orgs, onSaved, onDeleted }: {
  agency: AgencyManageOut; orgs: OrgOption[]; onSaved: () => void; onDeleted: () => void;
}) {
  const [form, setForm] = useState({
    name: agency.name,
    tagline: agency.tagline ?? "",
    intro_md: agency.intro_md,
    mandate_md: agency.mandate_md ?? "",
    contact_md: agency.contact_md ?? "",
    google_calendar_ics_url: agency.google_calendar_ics_url ?? "",
    is_published: agency.is_published,
    slug: agency.slug,
    org_id: agency.org_id ?? "",
    sort_order: agency.sort_order,
  });
  const [busy, setBusy] = useState(false);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const content = {
        name: form.name, tagline: nullable(form.tagline), intro_md: form.intro_md,
        mandate_md: nullable(form.mandate_md), contact_md: nullable(form.contact_md),
        google_calendar_ics_url: nullable(form.google_calendar_ics_url), is_published: form.is_published,
      };
      if (agency.can_admin) {
        await agenciesApi.adminUpdate(agency.id, {
          ...content, slug: form.slug, org_id: form.org_id || null, sort_order: form.sort_order,
        });
      } else {
        await agenciesApi.update(agency.id, content);
      }
      toast.success("已儲存");
      onSaved();
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "儲存失敗"));
    } finally { setBusy(false); }
  };

  const remove = async () => {
    const ok = await confirmAction({
      title: `刪除「${agency.name}」？`, description: "專頁與所有公開項目會一併刪除，無法復原。",
      confirmLabel: "刪除", danger: true,
    });
    if (!ok) return;
    try {
      await agenciesApi.remove(agency.id);
      toast.success("已刪除");
      onDeleted();
    } catch (cause) { toast.error(apiErrorMessage(cause, "刪除失敗")); }
  };

  return (
    <form onSubmit={save} className="space-y-4 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-4" aria-label="機關介紹">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">
          {agency.name}
          {agency.org_name && <span className="ml-2 text-sm font-normal text-[var(--text-muted)]">{agency.org_name}</span>}
        </h2>
        {agency.is_published && (
          <Link href={`/agencies/${encodeURIComponent(agency.slug)}`} target="_blank" className="inline-flex items-center gap-1 text-sm text-[var(--primary-text)]">
            查看公開頁 <ExternalLink size={14} aria-hidden />
          </Link>
        )}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="名稱"><TextInput required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="標語"><TextInput maxLength={200} value={form.tagline} onChange={(e) => setForm({ ...form, tagline: e.target.value })} /></Field>
      </div>
      <Field label="介紹（Markdown）"><TextArea value={form.intro_md} onChange={(e) => setForm({ ...form, intro_md: e.target.value })} /></Field>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label={agency.branch === "judicial" ? "職權與中立（Markdown）" : "職權與法源（Markdown）"}>
          <TextArea value={form.mandate_md} onChange={(e) => setForm({ ...form, mandate_md: e.target.value })} />
        </Field>
        <Field label="聯絡方式（Markdown）"><TextArea value={form.contact_md} onChange={(e) => setForm({ ...form, contact_md: e.target.value })} /></Field>
      </div>
      <Field label="Google 日曆公開 iCal 網址" hint="Google 日曆設定 → 整合日曆 → iCal 格式的公開網址">
        <TextInput type="url" maxLength={500} value={form.google_calendar_ics_url}
          pattern="https://calendar\.google\.com/calendar/ical/[A-Za-z0-9%._@\-]+/public/basic\.ics"
          placeholder="https://calendar.google.com/calendar/ical/…/public/basic.ics"
          onChange={(e) => setForm({ ...form, google_calendar_ics_url: e.target.value })} />
      </Field>
      {agency.can_admin && (
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="網址代稱">
            <TextInput required pattern="[a-z0-9][a-z0-9\-]*" maxLength={40} value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase() })} />
          </Field>
          <OrgSelect orgs={orgs.some((org) => org.id === form.org_id) || !form.org_id ? orgs : [...orgs, { id: form.org_id, name: agency.org_name ?? form.org_id }]}
            value={form.org_id} onChange={(org_id) => setForm({ ...form, org_id })} />
          <Field label="排序"><TextInput type="number" value={form.sort_order} onChange={(e) => setForm({ ...form, sort_order: Number(e.target.value) || 0 })} /></Field>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Toggle label="公開" checked={form.is_published} onChange={(is_published) => setForm({ ...form, is_published })} />
        <div className="flex gap-2">
          {agency.can_admin && (
            <button type="button" className="btn btn-secondary text-[var(--danger)]" onClick={() => void remove()}>
              <Trash2 size={16} aria-hidden /> 刪除機關
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy}><Save size={16} aria-hidden /> 儲存</button>
        </div>
      </div>
    </form>
  );
}

function EntriesPanel({ agency, canManageSurveys }: { agency: AgencyManageOut; canManageSurveys: boolean }) {
  const kinds = BRANCH_KINDS[agency.branch];
  const [kind, setKind] = useState<AgencyEntryKind>(kinds[0]);
  const [entries, setEntries] = useState<AgencyEntryOut[]>([]);
  const [topics, setTopics] = useState<AgencyCalendarTopicOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<AgencyEntryOut | "new" | null>(null);
  const [newDate, setNewDate] = useState("");
  const [month, setMonth] = useState(() => taipeiDate(new Date()).slice(0, 7));
  const [occurrence, setOccurrence] = useState<string | null>(null);
  const [choice, setChoice] = useState<{ entry: AgencyEntryOut; day: string } | null>(null);
  const [externalEvents, setExternalEvents] = useState<CalendarEventOut[]>([]);
  const [externalError, setExternalError] = useState("");
  const [surveyEdit, setSurveyEdit] = useState<CalendarEventOut | null>(null);
  const [googleEdit, setGoogleEdit] = useState<CalendarEventOut | null>(null);
  const externalRequest = useRef(0);
  const editorRef = useRef<HTMLDivElement>(null);
  const calendarActionRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [nextEntries, nextTopics] = await Promise.all([agenciesApi.entries(agency.id), agenciesApi.calendarTopics(agency.id)]);
      setEntries(nextEntries); setTopics(nextTopics);
    }
    catch (cause) { setError(apiErrorMessage(cause, "無法載入項目")); }
    finally { setLoading(false); }
  }, [agency.id]);
  useEffect(() => { void load(); }, [load]);
  const loadExternal = useCallback(async () => {
    const request = ++externalRequest.current;
    const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
    try {
      const events = await agenciesApi.calendar(`${month}-01`, last);
      if (request !== externalRequest.current) return;
      setExternalEvents(events.filter((item) => item.source === "survey" || item.source === "google"));
      setExternalError("");
    } catch (cause) { if (request === externalRequest.current) setExternalError(apiErrorMessage(cause, "無法載入問卷與 Google 日曆")); }
  }, [month]);
  useEffect(() => { void loadExternal(); }, [loadExternal]);
  useEffect(() => {
    if (!editing) return;
    editorRef.current?.scrollIntoView?.({ block: "nearest" });
    editorRef.current?.querySelector("input")?.focus();
  }, [editing]);
  useEffect(() => {
    if (!choice && !surveyEdit && !googleEdit) return;
    calendarActionRef.current?.scrollIntoView?.({ block: "nearest" });
    calendarActionRef.current?.focus({ preventScroll: true });
  }, [choice, surveyEdit, googleEdit]);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of entries) map.set(entry.kind, (map.get(entry.kind) ?? 0) + 1);
    return map;
  }, [entries]);
  const visible = entries.filter((entry) => entry.kind === kind);
  const calendarItems = useMemo(() => entries.flatMap((entry) => entry.show_on_calendar
    ? calendarOccurrences(entry, month).map((item) => ({ ...item, entry })) : []), [entries, month]);
  const monthEnd = `${shiftMonth(month, 1)}-01`;
  const mobileItems = [
    ...calendarItems.filter((item) => item.day < monthEnd && item.end >= `${month}-01`).map((item) => ({ date: item.day, entry: item.entry, event: null as CalendarEventOut | null })),
    ...externalEvents.map((event) => ({ date: event.date, entry: null as AgencyEntryOut | null, event })),
  ].sort((left, right) => left.date.localeCompare(right.date));
  const chooseEntry = (entry: AgencyEntryOut, day: string) => {
    setKind(entry.kind);
    if (entry.repeat_rule) setChoice({ entry, day });
    else { setOccurrence(null); setEditing(entry); }
  };
  const chooseExternal = (item: CalendarEventOut) => {
    if (item.source === "survey" && canManageSurveys) setSurveyEdit(item);
    else if (item.source === "google" && item.agency_id === agency.id) setGoogleEdit(item);
  };
  const calendarBusy = Boolean(editing || choice || surveyEdit || googleEdit);

  const remove = async (entry: AgencyEntryOut) => {
    const ok = await confirmAction({
      title: `刪除「${entry.title}」？`,
      description: entry.repeat_rule ? "此系列及單獨調整的日程會一併刪除。" : undefined,
      confirmLabel: "刪除", danger: true,
    });
    if (!ok) return;
    try {
      await agenciesApi.deleteEntry(agency.id, entry.id);
      setEntries((rows) => rows.filter((row) => row.id !== entry.id && row.parent_entry_id !== entry.id));
      toast.success("已刪除");
    } catch (cause) { toast.error(apiErrorMessage(cause, "刪除失敗")); }
  };

  return (
    <section className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-4" aria-labelledby="agency-entries-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">行事曆</h2>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-secondary" aria-label="上個月" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={18} aria-hidden /></button>
          <strong className="whitespace-nowrap" aria-live="polite">{month.slice(0, 4)} 年 {Number(month.slice(5))} 月</strong>
          <button type="button" className="btn btn-secondary" aria-label="下個月" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={18} aria-hidden /></button>
          <button type="button" className="btn btn-secondary" onClick={() => setMonth(taipeiDate(new Date()).slice(0, 7))}>今天</button>
        </div>
      </div>
      {agency.google_calendar_ics_url && <a className="inline-flex min-h-11 items-center text-sm text-[var(--primary-text)] underline" href={apiUrl("/agencies/google-calendar/authorize")} onClick={() => { try { sessionStorage.setItem("agency-calendar-active", agency.id); } catch { /* Selection is optional. */ } }}>連結或更換 Google 帳號</a>}
      {externalError && <p role="alert" className="text-sm text-[var(--danger)]">{externalError} <button type="button" className="underline" onClick={() => void loadExternal()}>重試</button></p>}
      {editing && <p className="text-sm text-[var(--text-muted)]">儲存或取消目前的編輯後，可選擇其他日程。</p>}
      <div className="overflow-x-auto">
        <table className="w-full table-fixed border-collapse text-sm" aria-label="日程月曆">
          <thead><tr>{["一", "二", "三", "四", "五", "六", "日"].map((day) => <th key={day} scope="col" className="p-2 text-left text-[var(--text-muted)]">{day}</th>)}</tr></thead>
          <tbody>{monthGrid(month).map((week, row) => (
            <tr key={row}>{week.map((day, column) => (
              <td key={day ?? column} className="h-16 align-top border border-[var(--border)] p-0.5 md:h-24 md:p-1">
                {day && <>
                  <button type="button" disabled={loading || Boolean(error) || calendarBusy} className="min-h-11 w-full rounded hover:bg-[var(--primary-dim)] focus-visible:outline focus-visible:outline-2 disabled:opacity-50" aria-label={`${day} 新增日程`} onClick={() => { setKind("event"); setNewDate(day); setOccurrence(null); setEditing("new"); }}>{Number(day.slice(8))}</button>
                  {(calendarItems.filter((item) => item.day <= day && item.end >= day).length + externalEvents.filter((item) => item.date <= day && (item.end_date ?? item.date) >= day).length) > 0 && <span className="block text-center text-xs text-[var(--primary-text)] md:hidden">{calendarItems.filter((item) => item.day <= day && item.end >= day).length + externalEvents.filter((item) => item.date <= day && (item.end_date ?? item.date) >= day).length} 項</span>}
                  {calendarItems.filter((item) => item.day <= day && item.end >= day).map(({ entry, day: occurrenceDay }) => (
                    <button type="button" key={`${entry.id}:${occurrenceDay}`} disabled={calendarBusy} className="hidden min-h-11 w-full truncate rounded px-1 py-1 text-left text-[var(--primary-text)] hover:bg-[var(--primary-dim)] focus-visible:outline focus-visible:outline-2 disabled:opacity-50 md:block" onClick={() => chooseEntry(entry, occurrenceDay)} aria-label={`編輯「${entry.title}」`}>{entry.title}{entry.is_published ? "" : "（未公開）"}</button>
                  ))}
                  {externalEvents.filter((item) => item.date <= day && (item.end_date ?? item.date) >= day).map((item) => item.source === "survey" && canManageSurveys ? (
                    <button type="button" key={item.id} disabled={calendarBusy} className="hidden min-h-11 w-full truncate rounded px-1 text-left text-[var(--primary-text)] hover:bg-[var(--primary-dim)] md:block" onClick={() => chooseExternal(item)} aria-label={`編輯問卷時間「${item.title}」`}>{item.title}</button>
                  ) : item.source === "google" && item.agency_id === agency.id ? (
                    <button type="button" key={item.id} disabled={calendarBusy} className="hidden min-h-11 w-full truncate rounded px-1 text-left text-[var(--primary-text)] hover:bg-[var(--primary-dim)] md:block" onClick={() => chooseExternal(item)} aria-label={`編輯 Google 日程「${item.title}」`}>{item.title}</button>
                  ) : <span key={item.id} className="hidden truncate px-1 py-1 text-xs text-[var(--text-secondary)] md:block">{item.title}</span>)}
                </>}
              </td>
            ))}</tr>
          ))}</tbody>
        </table>
      </div>
      <section className="md:hidden" aria-label="本月日程">
        <h3 className="font-semibold">本月日程</h3>
        {mobileItems.length === 0 ? <p className="py-2 text-sm text-[var(--text-muted)]">這個月沒有日程</p> : <ul className="divide-y divide-[var(--border)]">{mobileItems.map((item) => <li key={`${item.entry?.id ?? item.event?.id}:${item.date}`} className="flex items-center gap-3 py-2">
          <time className="shrink-0 text-sm text-[var(--text-muted)]" dateTime={item.date}>{Number(item.date.slice(5, 7))}/{Number(item.date.slice(8))}</time>
          {item.entry ? <button type="button" className="min-h-11 flex-1 text-left text-[var(--primary-text)]" disabled={calendarBusy} onClick={() => chooseEntry(item.entry!, item.date)} aria-label={`編輯「${item.entry.title}」`}>{item.entry.title}{item.entry.is_published ? "" : "（未公開）"}</button>
            : item.event && ((item.event.source === "survey" && canManageSurveys) || (item.event.source === "google" && item.event.agency_id === agency.id)) ? <button type="button" className="min-h-11 flex-1 text-left text-[var(--primary-text)]" disabled={calendarBusy} onClick={() => chooseExternal(item.event!)} aria-label={item.event.source === "survey" ? `編輯問卷時間「${item.event.title}」` : `編輯 Google 日程「${item.event.title}」`}>{item.event.title}</button>
            : <span className="min-h-11 flex-1 py-2 text-sm text-[var(--text-secondary)]">{item.event?.title}</span>}
        </li>)}</ul>}
      </section>
      {(surveyEdit || googleEdit || choice) && <div ref={calendarActionRef} tabIndex={-1}>
      {surveyEdit && <SurveyCalendarEditor key={surveyEdit.id} event={surveyEdit} onClose={() => setSurveyEdit(null)} onSaved={() => { setSurveyEdit(null); void loadExternal(); }} />}
      {googleEdit && <GoogleCalendarEditor key={googleEdit.id} agencyId={agency.id} event={googleEdit} onClose={() => setGoogleEdit(null)} onSaved={() => { setGoogleEdit(null); void loadExternal(); }} />}
      {choice && <div role="group" aria-label="選擇重複日程的編輯範圍" className="space-y-2 rounded-lg border border-[var(--border)] p-3">
        <p>編輯「{choice.entry.title}」的範圍</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" onClick={() => { setOccurrence(choice.day); setEditing(entryAtOccurrence(choice.entry, choice.day)); setChoice(null); }}>只修改 {choice.day}</button>
          <button type="button" className="btn btn-secondary" onClick={() => { setOccurrence(null); setEditing(choice.entry); setChoice(null); }}>修改整個系列</button>
          <button type="button" className="btn btn-secondary" onClick={() => setChoice(null)}>取消</button>
        </div>
      </div>}
      </div>}
      <CalendarTopics agencyId={agency.id} topics={topics} onSaved={(saved) => setTopics((rows) => [...rows.filter((row) => row.id !== saved.id), saved])} />
      <h2 id="agency-entries-title" className="text-lg font-semibold text-[var(--text-primary)]">公開項目</h2>
      <div role="tablist" aria-label="項目類型" className="flex flex-wrap gap-1">
        {kinds.map((item) => (
          <button key={item} type="button" role="tab" aria-selected={item === kind}
            disabled={Boolean(editing)} onClick={() => setKind(item)}
            className={`rounded-full border px-3 py-1 text-sm ${
              item === kind
                ? "border-[var(--primary)] text-[var(--primary-text)]"
                : "border-[var(--border)] text-[var(--text-secondary)]"
            }`}>
            {KIND_META[item].label}<span className="ml-1 text-[var(--text-muted)]">{counts.get(item) ?? 0}</span>
          </button>
        ))}
      </div>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      {editing ? (
        <div ref={editorRef}><EntryForm
          key={editing === "new" ? `new-${kind}-${newDate}` : editing.id}
          agencyId={agency.id}
          topics={topics}
          occurrence={occurrence}
          initial={editing === "new" ? { ...emptyEntry(kind), occurred_on: newDate || null } : editing}
          entryId={editing === "new" ? null : editing.id}
          onDone={(saved) => {
            if (saved && occurrence) void load();
            else if (saved) setEntries((rows) => [saved, ...rows.filter((row) => row.id !== saved.id)]);
            setOccurrence(null);
            setEditing(null);
          }}
        /></div>
      ) : (
        <button type="button" className="btn btn-secondary" onClick={() => { setNewDate(""); setEditing("new"); }}>
          <Plus size={16} aria-hidden /> 新增{KIND_META[kind].label}
        </button>
      )}
      {loading ? (
        <p className="text-sm text-[var(--text-muted)]" role="status">載入中…</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-[var(--text-muted)]">尚無{KIND_META[kind].label}</p>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {visible.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="truncate font-medium text-[var(--text-primary)]">{entry.title}</p>
                <p className="text-xs text-[var(--text-muted)]">
                  {[
                    entry.is_published ? "已公開" : "未公開",
                    entry.occurred_on && formatTwDate(entry.occurred_on),
                    entry.status && STATUS_LABEL[entry.status],
                    entry.show_on_calendar && "行事曆",
                  ].filter(Boolean).join("・")}
                </p>
              </div>
              <div className="flex gap-1">
                <button type="button" disabled={Boolean(editing)} className="btn btn-secondary" onClick={() => setEditing(entry)} aria-label={`編輯「${entry.title}」`}>
                  <Pencil size={14} aria-hidden />
                </button>
                <button type="button" disabled={Boolean(editing)} className="btn btn-secondary text-[var(--danger)]" onClick={() => void remove(entry)} aria-label={`刪除「${entry.title}」`}>
                  <Trash2 size={14} aria-hidden />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function EntryForm({ agencyId, topics, occurrence, initial, entryId, onDone }: {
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

  const submit = async (event: React.FormEvent) => {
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
