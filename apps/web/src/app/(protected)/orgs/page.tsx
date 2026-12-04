"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { orgsApi, apiErrorMessage } from "@/lib/api";
import type { OrgRead } from "@/lib/api";
import { ListPageSkeleton } from "@/components/ui/Skeleton";
import SmartEmptyState from "@/components/ui/SmartEmptyState";

export default function OrgsPage() {
  const [orgs, setOrgs] = useState<OrgRead[]>([]);
  const [loading, setLoading] = useState(true);
  const [showInactive, setShowInactive] = useState(false);

  useEffect(() => {
    orgsApi.list()
      .then(setOrgs)
      .catch(e => toast.error(apiErrorMessage(e, "載入失敗")))
      .finally(() => setLoading(false));
  }, []);

  // 建立樹狀結構（頂層：parent_id == null）
  const visibleOrgs = showInactive ? orgs : orgs.filter(o => o.is_active);
  const roots = visibleOrgs.filter(o => !o.parent_id || !visibleOrgs.some(parent => parent.id === o.parent_id));
  const childrenOf = (id: string) => visibleOrgs.filter(o => o.parent_id === id);
  const activeCount = orgs.filter(o => o.is_active).length;
  const inactiveCount = orgs.length - activeCount;

  function OrgCard({ org, depth = 0 }: { org: OrgRead; depth?: number }) {
    const children = childrenOf(org.id);
    return (
      <div className="min-w-0">
        <Link
          href={`/orgs/${org.id}`}
          className="group flex min-h-11 min-w-0 items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-3 no-underline transition-[color,background-color,border-color,opacity,box-shadow,transform] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)] sm:items-center sm:px-4"
        >
          {/* 縮排指示 */}
          {depth > 0 && (
            <div className="mt-1 flex size-3 shrink-0 items-end justify-end sm:mt-0">
              <div className="size-2 rounded-bl border-b border-l border-[var(--border-strong)]" />
            </div>
          )}
          <div className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold sm:mt-0 ${org.is_active
            ? "bg-[var(--primary-dim)] text-[var(--primary-text)]"
            : "bg-[var(--bg-surface)] text-[var(--text-muted)]"}`}>
            {org.name.charAt(0)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 break-words text-sm font-semibold text-[var(--text-primary)]">
                {org.name}
              </p>
              {!org.is_active && (
                <span className="rounded-full border border-[var(--warning-border)] bg-[var(--warning-dim)] px-2 py-0.5 text-xs font-medium text-[var(--warning)]">
                  停用
                </span>
              )}
            </div>
            {org.description && (
              <p className="mt-1 line-clamp-2 break-words text-xs leading-5 text-[var(--text-muted)]">
                {org.description}
              </p>
            )}
          </div>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
            className="mt-1 shrink-0 text-[var(--primary-text)] opacity-50 transition-opacity group-hover:opacity-100 sm:mt-0"
          >
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </Link>
        {children.length > 0 && (
          <div className="ml-3 mt-2 space-y-2 border-l border-[var(--border)] pl-3 sm:ml-4 sm:pl-4">
            {children.map(c => <OrgCard key={c.id} org={c} depth={depth + 1} />)}
          </div>
        )}
      </div>
    );
  }

  return (
    <main className="mx-auto w-full max-w-4xl space-y-6 px-4 py-5 sm:px-6 sm:py-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-3xl">
              組織總覽
            </h1>
            <p className="mt-1 text-sm leading-6 text-[var(--text-muted)]">
              依層級瀏覽組織架構，選取組織可查看詳細資料。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <span className="rounded-full bg-[var(--primary-dim)] px-3 py-1 text-xs font-medium text-[var(--primary-text)]">
              {activeCount} 個有效組織
            </span>
            <span className="rounded-full bg-[var(--bg-hover)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)]">
              {inactiveCount} 個停用組織
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowInactive(v => !v)}
          aria-pressed={showInactive}
          className={`min-h-11 w-full cursor-pointer rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors sm:w-auto ${showInactive
            ? "border-[var(--border)] bg-[var(--primary-dim)] text-[var(--primary-text)]"
            : "border-[var(--border)] bg-transparent text-[var(--text-secondary)]"}`}
        >
          {showInactive ? "隱藏停用組織" : "顯示停用組織"}
        </button>
      </header>

      {loading ? (
        <ListPageSkeleton rows={5} showHeader={false} showFilters={false} />
      ) : visibleOrgs.length === 0 ? (
        <SmartEmptyState reason="new" subject="組織" message="尚未建立任何組織，請聯絡管理員設定組織架構" />
      ) : (
        <div className="space-y-3">
          {roots.map(org => <OrgCard key={org.id} org={org} />)}
        </div>
      )}
    </main>
  );
}
