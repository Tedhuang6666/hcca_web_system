"use client";

import Link from "next/link";
import { useState } from "react";
import { ExternalLink } from "lucide-react";

import { apiErrorMessage, projectsApi } from "@/lib/api";
import type { ProjectListItem, ProjectLinkType, ProjectOut } from "@/lib/types";

const PROJECT_STATUS_LABEL: Record<string, string> = {
  planning: "規劃中",
  active: "進行中",
  completed: "已完成",
  canceled: "已取消",
};

export default function LinkToProjectAction({
  targetType,
  targetId,
  agencyId,
}: {
  targetType: ProjectLinkType;
  targetId: string;
  agencyId?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectListItem[] | null>(null);
  const [projectId, setProjectId] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [linkedProject, setLinkedProject] = useState<ProjectOut | null>(null);
  const compatibleProjects = projects?.filter((project) =>
    !agencyId || !project.agency_id || project.agency_id === agencyId
  ) ?? [];

  const openPicker = async () => {
    setOpen(true);
    setError("");
    if (projects) return;
    setLoading(true);
    try {
      setProjects(await projectsApi.list());
    } catch (cause) {
      setError(apiErrorMessage(cause, "無法載入活動，請重試。"));
    } finally {
      setLoading(false);
    }
  };

  const linkToProject = async () => {
    if (!projectId || saving) return;
    setSaving(true);
    setError("");
    try {
      const project = await projectsApi.addLink(projectId, {
        target_type: targetType,
        target_id: targetId,
      });
      setLinkedProject(project);
      setOpen(false);
    } catch (cause) {
      setError(apiErrorMessage(cause, "無法加入活動，請確認活動權限後重試。"));
    } finally {
      setSaving(false);
    }
  };

  if (linkedProject) {
    return (
      <p className="text-sm text-[var(--text-secondary)]" role="status">
        已加入活動「
        <Link className="font-medium text-[var(--primary-text)] underline underline-offset-2"
          href={`/projects/${linkedProject.id}`}>
          {linkedProject.title}
        </Link>
        」
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {!open && (
        <button type="button" className="btn btn-secondary min-h-11" onClick={() => void openPicker()}>
          加入活動
        </button>
      )}
      {open && (
        <div className="max-w-xl space-y-3 rounded-xl border border-[var(--border)] p-3">
          <div>
            <label htmlFor={`project-link-${targetType}-${targetId}`} className="text-sm font-medium">
              選擇要關聯的活動
            </label>
            {agencyId && (
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                只列出同機關或尚未指定機關的活動。
              </p>
            )}
          </div>
          {loading ? (
            <p className="text-sm text-[var(--text-muted)]" role="status">載入活動中…</p>
          ) : projects === null ? (
            <button type="button" className="btn btn-secondary min-h-11" onClick={() => void openPicker()}>
              重試載入
            </button>
          ) : compatibleProjects.length === 0 ? (
            <div className="space-y-1">
              <p className="text-sm text-[var(--text-muted)]">目前沒有可關聯的活動。</p>
              <Link href="/projects" target="_blank" rel="noreferrer"
                className="text-sm font-medium text-[var(--primary-text)] underline underline-offset-2">
                開啟活動管理 <ExternalLink size={12} aria-hidden="true" className="ml-1 inline-block align-text-top" />
                <span className="sr-only">（另開分頁）</span>
              </Link>
            </div>
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <select id={`project-link-${targetType}-${targetId}`} className="input min-h-11 min-w-56"
                value={projectId} onChange={(event) => setProjectId(event.target.value)}>
                <option value="">選擇活動</option>
                {compatibleProjects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.title}・{PROJECT_STATUS_LABEL[project.status] ?? project.status}
                  </option>
                ))}
              </select>
              <button type="button" className="btn btn-primary min-h-11"
                disabled={!projectId || saving} onClick={() => void linkToProject()}>
                {saving ? "加入中…" : "確認加入"}
              </button>
              <button type="button" className="btn btn-ghost min-h-11"
                disabled={saving} onClick={() => setOpen(false)}>
                取消
              </button>
            </div>
          )}
          {error && <p className="text-sm text-[var(--danger)]" role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}
