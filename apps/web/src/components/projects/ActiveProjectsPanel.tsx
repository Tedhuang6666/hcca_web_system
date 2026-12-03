"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight, Plus } from "lucide-react";
import { apiErrorMessage, projectsApi } from "@/lib/api";
import type { ProjectListItem } from "@/lib/types";
import { LoadingState } from "@/components/ui/LoadingState";
import ProjectRow from "./ProjectRow";

/** 首頁的活動入口：直接列出進行中活動的下一步。 */
export default function ActiveProjectsPanel() {
  const [projects, setProjects] = useState<ProjectListItem[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    projectsApi.list()
      .then(setProjects)
      .catch(cause => setError(apiErrorMessage(cause, "無法載入活動與事情")));
  }, []);

  return (
    <section className="dashboard-focus-main" aria-labelledby="dashboard-projects-title">
      <div className="dashboard-section-heading">
        <h2 id="dashboard-projects-title">活動與事情</h2>
        <Link href="/projects" className="dashboard-text-link">
          {projects?.length ? "全部" : "新增"}
          {projects?.length ? <ChevronRight size={14} aria-hidden={true} /> : <Plus size={14} aria-hidden={true} />}
        </Link>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger!">{error}</p>
      ) : projects === null ? (
        <LoadingState title="正在載入活動與事情" compact plain />
      ) : projects.length === 0 ? (
        <p className="dashboard-quiet-state">還沒有進行中的活動或事情</p>
      ) : (
        <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-[var(--radius-lg)] border border-border!">
          {projects.slice(0, 3).map(project => <ProjectRow key={project.id} project={project} />)}
        </ul>
      )}
    </section>
  );
}
