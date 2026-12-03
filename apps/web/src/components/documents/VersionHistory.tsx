"use client";
import { useState } from "react";
import type { RevisionOut } from "@/lib/types";

export function VersionHistory({ revisions }: { revisions: RevisionOut[] }) {
  const [expanded, setExpanded] = useState<string | null>(null);

  if (revisions.length === 0) {
    return (
      <div className="card p-4">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-widest text-[var(--text-muted)]">
          版本歷程
        </h2>
        <p className="text-xs text-[var(--text-disabled)]">尚無版本記錄</p>
      </div>
    );
  }

  const sorted = [...revisions].sort((a, b) => b.revision_number - a.revision_number);

  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 mb-3">
        <h2 className="text-xs font-semibold uppercase tracking-widest text-[var(--text-muted)]">
          版本歷程
        </h2>
        <span
          className="badge border border-[var(--primary-dim)]! bg-[var(--primary-dim)]! text-xs text-[var(--primary-text)]!">
          {revisions.length}
        </span>
      </div>

      <ul className="space-y-1.5" aria-label="版本列表">
        {sorted.map((rev) => {
          const isOpen = expanded === rev.id;
          return (
            <li key={rev.id}>
              <button
                onClick={() => setExpanded(isOpen ? null : rev.id)}
                aria-expanded={isOpen}
                className={`flex min-h-11! w-full min-w-0 flex-col justify-between gap-2 rounded-xl border px-3 py-2.5 text-left text-xs transition-[color,background-color,border-color,opacity,box-shadow,transform] sm:flex-row sm:items-center sm:gap-3 ${
                  isOpen
                    ? "border-[var(--border-focus)]! bg-[var(--primary-dim)]! text-[var(--primary-text)]!"
                    : "border-[var(--border)]! bg-[var(--bg-elevated)]! text-[var(--text-secondary)]!"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 font-mono font-bold text-[var(--primary-text)]">
                    v{rev.revision_number}
                  </span>
                  <span className="min-w-0 break-words text-[var(--text-primary)] sm:max-w-36">
                    {rev.title}
                  </span>
                </div>
                <div className="flex min-w-0 items-center justify-between gap-2 sm:flex-shrink-0 sm:justify-end">
                  {rev.change_note && (
                    <span className="hidden min-w-0 break-words text-[var(--text-muted)] sm:block sm:max-w-24 sm:truncate">
                      {rev.change_note}
                    </span>
                  )}
                  <span className="shrink-0 whitespace-nowrap tabular-nums text-[var(--text-muted)]">
                    {new Date(rev.created_at).toLocaleDateString("zh-TW")}
                  </span>
                  <svg
                    width="12" height="12" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
                    className={`h-3 w-3 shrink-0 text-[var(--text-muted)] transition-transform duration-200 ${isOpen ? "rotate-180" : "rotate-0"}`}
                    aria-hidden="true">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </div>
              </button>

              {isOpen && (
                <div className="animate-fade-in mt-1 break-words whitespace-pre-wrap rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3 font-mono text-xs text-[var(--text-secondary)]">
                  {rev.content || (
                    <span className="text-[var(--text-disabled)]">（無內容）</span>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
