"use client";

import { useEffect, useState, type SubmitEvent } from "react";
import { toast } from "sonner";

import { Field, TextInput } from "@/components/site/PublicSiteAdminFields";
import { apiErrorMessage, projectsApi } from "@/lib/api";
import type { ProjectListItem } from "@/lib/types";

const NEW_ACTIVITY = "new";

/** 行事曆以活動為主：點日期就把這天加進某個活動的時程，存檔後自動上行事曆。 */
export default function AddToActivity({ agencyId, day, onClose, onAdded }: {
  agencyId: string; day: string; onClose: () => void; onAdded: () => void;
}) {
  const [projects, setProjects] = useState<ProjectListItem[] | null>(null);
  const [projectId, setProjectId] = useState("");
  const [label, setLabel] = useState("");
  const [time, setTime] = useState("12:00");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    projectsApi.list()
      .then(rows => { setProjects(rows); setProjectId(rows[0]?.id ?? NEW_ACTIVITY); })
      .catch(() => { setProjects([]); setProjectId(NEW_ACTIVITY); });
  }, []);

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true); setError("");
    const name = label.trim();
    const starts_at = new Date(`${day}T${time}:00+08:00`).toISOString();
    try {
      if (projectId === NEW_ACTIVITY) {
        const created = await projectsApi.create({
          title: name, project_type: "meeting", use_template: false, agency_id: agencyId,
        });
        await projectsApi.setMilestones(created.id, [{ label: name, starts_at }]);
      } else {
        const project = await projectsApi.get(projectId);
        await projectsApi.setMilestones(projectId, [
          ...project.milestones.map(item => ({
            id: item.id, label: item.label, starts_at: item.starts_at, ends_at: item.ends_at,
            repeat_daily: item.repeat_daily, location: item.location,
          })),
          { label: name, starts_at },
        ]);
      }
      toast.success("已加入活動時程並更新行事曆");
      onAdded();
    } catch (cause) {
      setError(apiErrorMessage(cause, "無法加入活動"));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-[var(--border)] p-3" aria-label={`${day} 加到活動`}>
      <h3 className="font-semibold">{day} 加到活動</h3>
      {projects === null ? <p role="status" className="text-sm text-[var(--text-muted)]">載入活動…</p> : <>
        <Field label="活動">
          <select className="input" value={projectId} onChange={event => setProjectId(event.target.value)}>
            {projects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
            <option value={NEW_ACTIVITY}>建立新的會議活動</option>
          </select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
          <Field label={projectId === NEW_ACTIVITY ? "活動名稱" : "這一天要做什麼"}>
            <TextInput required maxLength={100} value={label} onChange={event => setLabel(event.target.value)}
              placeholder={projectId === NEW_ACTIVITY ? "例如：期末校務會議" : "例如：第二次部長會議"} />
          </Field>
          <Field label="時間"><TextInput required type="time" value={time} onChange={event => setTime(event.target.value)} /></Field>
        </div>
      </>}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary" disabled={busy || projects === null || !label.trim()}>{busy ? "加入中…" : "加入"}</button>
        <button type="button" className="btn btn-secondary" onClick={onClose}>取消</button>
      </div>
    </form>
  );
}
