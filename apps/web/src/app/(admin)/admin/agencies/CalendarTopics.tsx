"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ExternalLink, Plus, Save, Trash2 } from "lucide-react";

import { Field, TextInput, Toggle } from "@/components/site/PublicSiteAdminFields";
import { agenciesApi, announcementsApi, apiErrorMessage, projectsApi } from "@/lib/api";
import type { AgencyCalendarTopicOut, AnnouncementListItem, ProjectListItem } from "@/lib/types";

export default function CalendarTopics({ agencyId, topics, onSaved }: {
  agencyId: string;
  topics: AgencyCalendarTopicOut[];
  onSaved: (topic: AgencyCalendarTopicOut) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [links, setLinks] = useState<{ label: string; url: string }[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [announcements, setAnnouncements] = useState<AnnouncementListItem[] | null>(null);
  const [projectId, setProjectId] = useState("");
  const [isPublic, setIsPublic] = useState(true);
  const [projects, setProjects] = useState<ProjectListItem[]>([]);
  useEffect(() => { projectsApi.list().then(setProjects).catch(() => setProjects([])); }, []);
  const projectTitle = (id: string | null | undefined) => projects.find((item) => item.id === id)?.title;
  const edit = (topic?: AgencyCalendarTopicOut) => {
    setEditingId(topic?.id ?? null);
    setName(topic?.name ?? "");
    setProjectId(topic?.project_id ?? "");
    setIsPublic(topic?.is_public ?? true);
    setLinks(topic?.links ?? []);
    setError("");
    setOpen(true);
  };
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const body = {
        name: name.trim(), project_id: projectId || null, is_public: isPublic,
        links: links.map((link) => ({ label: link.label.trim(), url: link.url.trim() })),
      };
      const saved = editingId
        ? await agenciesApi.updateCalendarTopic(agencyId, editingId, body)
        : await agenciesApi.createCalendarTopic(agencyId, body);
      onSaved(saved);
      setOpen(false);
    } catch (cause) {
      setError(apiErrorMessage(cause, "無法儲存主題，請檢查名稱與連結後重試。"));
    } finally { setBusy(false); }
  };
  const loadAnnouncements = async () => {
    try {
      const rows = await announcementsApi.list({ limit: 100 });
      setAnnouncements(rows.filter((item) => item.audience_type === "all"));
    } catch (cause) {
      setError(apiErrorMessage(cause, "無法載入公告，請重試或手動輸入連結。"));
    }
  };
  return <details className="border-t border-[var(--border)] pt-4">
    <summary className="cursor-pointer font-semibold">活動主題與相關連結</summary>
    <div className="mt-3 space-y-3">
      {topics.map((topic) => <div key={topic.id} className="flex items-center justify-between gap-3">
        <span>{topic.name}{projectTitle(topic.project_id) && <span className="text-sm text-[var(--text-muted)]">　→ {projectTitle(topic.project_id)}</span>}{!topic.is_public && <span className="text-sm text-[var(--text-muted)]">　僅內部</span>}</span><button type="button" className="btn btn-secondary" onClick={() => edit(topic)}>編輯主題</button>
      </div>)}
      {!open && <button type="button" className="btn btn-secondary" onClick={() => edit()}><Plus size={16} aria-hidden />新增主題</button>}
      {open && <form onSubmit={save} className="space-y-3" aria-label={editingId ? "編輯日程主題" : "新增日程主題"}>
        <Field label="主題名稱"><TextInput required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} /></Field>
        <Field label="對應活動"><select className="input" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
          <option value="">同名的活動</option>
          {projects.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></Field>
        <Toggle label="公開到網站行事曆" checked={isPublic} onChange={setIsPublic} />
        {links.map((link, index) => <div key={index} className="grid items-end gap-2 sm:grid-cols-[1fr_2fr_auto]">
          <Field label={`連結名稱 ${index + 1}`}><TextInput required maxLength={100} value={link.label} onChange={(event) => setLinks(links.map((item, i) => i === index ? { ...item, label: event.target.value } : item))} /></Field>
          <Field label={`連結網址 ${index + 1}`}><TextInput required maxLength={500} value={link.url} placeholder="/announcements/…" onChange={(event) => setLinks(links.map((item, i) => i === index ? { ...item, url: event.target.value } : item))} /></Field>
          <button type="button" className="btn btn-secondary" aria-label={`移除連結 ${index + 1}`} onClick={() => setLinks(links.filter((_, i) => i !== index))}><Trash2 size={16} aria-hidden /></button>
        </div>)}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-secondary" disabled={links.length >= 20} onClick={() => setLinks([...links, { label: "", url: "" }])}><Plus size={16} aria-hidden />新增連結</button>
          <button type="button" className="btn btn-secondary" disabled={links.length >= 20} onClick={() => void loadAnnouncements()}>選擇既有公告</button>
          <Link className="btn btn-secondary" href="/announcements/new" target="_blank"><ExternalLink size={14} aria-hidden="true" />建立公告<span className="sr-only">（另開分頁）</span></Link>
        </div>
        {announcements && <Field label="選擇公開公告"><select className="input" value="" onChange={(event) => {
          const selected = announcements.find((item) => item.id === event.target.value);
          if (selected) setLinks([...links, { label: selected.title, url: `/announcements/${selected.id}` }]);
          setAnnouncements(null);
        }}><option value="">選擇公告</option>{announcements.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></Field>}
        {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
        <div className="flex gap-2"><button type="submit" className="btn btn-primary" disabled={busy}><Save size={16} aria-hidden />儲存主題</button><button type="button" className="btn btn-secondary" onClick={() => setOpen(false)}>取消</button></div>
      </form>}
    </div>
  </details>;
}
