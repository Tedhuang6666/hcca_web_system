"use client";

import { useCallback, useEffect, useState, type SubmitEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Plus } from "lucide-react";
import { apiErrorMessage, projectsApi } from "@/lib/api";
import type { ProjectListItem, ProjectType } from "@/lib/types";
import { usePermissions } from "@/hooks/usePermissions";
import { STATUS_META, TYPE_META, formatDateTime, relativeTime } from "@/components/projects/projectMeta";

export default function ProjectsPage() {
  const { can } = usePermissions();
  const [projects, setProjects] = useState<ProjectListItem[] | null>(null);
  const [error, setError] = useState("");
  const [showClosed, setShowClosed] = useState(false);
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    setError("");
    projectsApi.list(showClosed)
      .then(setProjects)
      .catch(cause => setError(apiErrorMessage(cause, "無法載入活動與事情")));
  }, [showClosed]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="mx-auto min-w-0 max-w-4xl space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-xl font-semibold text-fg-primary!">活動與事情</h1>
        <div className="flex flex-wrap gap-2">
          <label className="inline-flex min-h-11 items-center gap-2 text-sm text-fg-secondary!">
            <input type="checkbox" checked={showClosed} onChange={event => setShowClosed(event.target.checked)} />
            顯示已結束
          </label>
          {can("project:manage") && (
            <button type="button" className="btn btn-primary min-h-11" onClick={() => setCreating(true)}>
              <Plus size={14} aria-hidden /> 新增
            </button>
          )}
        </div>
      </header>

      {creating && <CreateProject onCancel={() => setCreating(false)} />}

      {error ? (
        <div role="alert" className="rounded-lg border border-border! bg-surface! p-4 text-sm text-danger!">
          {error}
          <button type="button" className="btn btn-ghost ml-3 min-h-11" onClick={load}>重試</button>
        </div>
      ) : projects === null ? (
        <div className="flex justify-center py-12"><Loader2 size={24} className="animate-spin text-[var(--text-disabled)]" aria-label="載入中" /></div>
      ) : projects.length === 0 ? (
        <div className="rounded-[var(--radius-lg)] border border-border! bg-surface! py-14 text-center">
          <p className="text-sm font-medium text-fg-primary!">還沒有進行中的活動或事情</p>
          {can("project:manage") && !creating && (
            <button type="button" className="btn btn-primary mt-4 min-h-11" onClick={() => setCreating(true)}>
              <Plus size={14} aria-hidden /> 新增第一個
            </button>
          )}
        </div>
      ) : (
        <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-[var(--radius-lg)] border border-border! bg-surface!">
          {projects.map(project => <ProjectRow key={project.id} project={project} />)}
        </ul>
      )}
    </div>
  );
}

function ProjectRow({ project }: { project: ProjectListItem }) {
  const status = STATUS_META[project.status] ?? STATUS_META.planning;
  const percent = project.steps_total ? Math.round((project.steps_done / project.steps_total) * 100) : 0;
  return (
    <li>
      <Link href={`/projects/${project.id}`} className="block px-4 py-3 no-underline hover:bg-hover!">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-medium text-fg-primary!">{project.title}</span>
          <span className="text-xs text-fg-muted!">{TYPE_META[project.project_type]?.label ?? project.project_type}</span>
          <span className={`text-xs ${status.tone}`}>{status.label}</span>
          {project.owner_name && <span className="text-xs text-fg-muted!">{project.owner_name}</span>}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {project.next.step_label ? (
            <span className="text-fg-secondary!">下一步：<strong className="text-fg-primary!">{project.next.step_label}</strong></span>
          ) : project.steps_total > 0 ? (
            <span className="text-success!">步驟都完成了</span>
          ) : null}
          {project.next.milestone_label && project.next.milestone_at && (
            <span className="text-fg-secondary!" title={formatDateTime(project.next.milestone_at)}>
              {project.next.milestone_label}：{relativeTime(project.next.milestone_at)}
            </span>
          )}
        </div>
        {project.steps_total > 0 && (
          <div className="mt-2 flex items-center gap-2" aria-label={`完成 ${project.steps_done} / ${project.steps_total} 步`}>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-hover!">
              <div className="h-full rounded-full bg-[var(--primary)]" style={{ width: `${percent}%` }} />
            </div>
            <span className="text-xs tabular-nums text-fg-muted!">{project.steps_done}/{project.steps_total}</span>
          </div>
        )}
      </Link>
    </li>
  );
}

function CreateProject({ onCancel }: { onCancel: () => void }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [projectType, setProjectType] = useState<ProjectType>("sale");
  const [busy, setBusy] = useState(false);

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    try {
      const project = await projectsApi.create({ title: title.trim(), project_type: projectType, use_template: true });
      toast.success("已建立，接著設定時程");
      router.push(`/projects/${project.id}`);
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "建立失敗"));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4 rounded-[var(--radius-lg)] border border-border! bg-surface! p-4" aria-label="新增活動或事情">
      <label className="block space-y-1 text-sm">
        <span className="font-medium text-fg-primary!">名稱</span>
        <input required autoFocus maxLength={200} className="input min-h-11 w-full" value={title}
          onChange={event => setTitle(event.target.value)} placeholder="例如：聖誕傳情" />
      </label>
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-fg-primary!">類型</legend>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(TYPE_META) as ProjectType[]).map(type => (
            <label key={type}
              className={`flex min-h-11 cursor-pointer flex-col rounded-lg border px-3 py-2 ${projectType === type ? "border-[var(--primary)] bg-accent-soft!" : "border-border!"}`}>
              <span className="flex items-center gap-2 text-sm font-medium text-fg-primary!">
                <input type="radio" name="project-type" value={type} checked={projectType === type}
                  onChange={() => setProjectType(type)} />
                {TYPE_META[type].label}
              </span>
              <span className="mt-0.5 pl-6 text-xs text-fg-muted!">{TYPE_META[type].hint}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost min-h-11" onClick={onCancel}>取消</button>
        <button type="submit" className="btn btn-primary min-h-11" disabled={busy || !title.trim()}>
          {busy ? "建立中…" : "建立"}
        </button>
      </div>
    </form>
  );
}
