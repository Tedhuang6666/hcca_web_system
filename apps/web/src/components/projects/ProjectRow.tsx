import Link from "next/link";
import type { ProjectListItem } from "@/lib/types";
import { STATUS_META, TYPE_META, formatDateTime, relativeTime } from "./projectMeta";

export default function ProjectRow({ project }: { project: ProjectListItem }) {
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
