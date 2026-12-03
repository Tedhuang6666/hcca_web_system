"use client";
import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, Archive, Search } from "lucide-react";
import { regulationsApi, regulationHref, apiErrorMessage } from "@/lib/api";
import type { RegulationListItem, RegulationCategory } from "@/lib/types";
import { ListPageSkeleton } from "@/components/ui/Skeleton";
import SmartEmptyState from "@/components/ui/SmartEmptyState";
import { RegulationCategoryBadge } from "@/components/ui/StatusBadge";

const CATEGORIES: { key: RegulationCategory | "all"; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "constitution", label: "憲章" },
  { key: "ordinance", label: "條例" },
  { key: "procedure", label: "辦法" },
];

export default function ArchivedRegulationsPage() {
  const [regs, setRegs] = useState<RegulationListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<RegulationCategory | "all">("all");
  const [search, setSearch] = useState("");

  useEffect(() => {
    setLoading(true);
    regulationsApi
      .list({ workflow_status: "archived", limit: "100" })
      .then(setRegs)
      .catch((e) => toast.error(apiErrorMessage(e, "載入失敗")))
      .finally(() => setLoading(false));
  }, []);

  const displayed = useMemo(() => {
    return regs
      .filter((r) => category === "all" || r.category === category)
      .filter((r) => !search.trim() || r.title.toLowerCase().includes(search.toLowerCase()))
      .sort((a, b) => (b.repealed_date ?? "").localeCompare(a.repealed_date ?? ""));
  }, [regs, category, search]);

  return (
    <div className="app-page-width space-y-6">
      <header className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <Link
            href="/regulations"
            className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm text-fg-muted underline-offset-4 hover:text-fg-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text"
          >
            <ArrowLeft size={16} aria-hidden /> 回到法規列表
          </Link>
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-elevated text-fg-muted ring-1 ring-inset ring-border">
              <Archive size={20} aria-hidden />
            </span>
            <h1 className="min-w-0 break-words text-2xl font-semibold tracking-tight text-fg-primary sm:text-3xl">
              廢止法規
            </h1>
          </div>
        </div>
      </header>

      {/* 搜尋 + 分類 */}
      <section className="card grid min-w-0 gap-4 p-4 sm:p-5 xl:grid-cols-[minmax(16rem,0.8fr)_minmax(0,1.2fr)] xl:items-center">
        <div className="relative min-w-0">
          <Search
            size={16}
            aria-hidden
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-muted"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜尋廢止法規…"
            className="input min-h-11 w-full min-w-0 pl-11"
            aria-label="搜尋廢止法規"
          />
        </div>
        <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label="法規分類篩選">
          {CATEGORIES.map(({ key, label }) => {
            const active = category === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => setCategory(key)}
                className={`min-h-11 cursor-pointer whitespace-nowrap rounded-full border px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text ${
                  active
                    ? "border-border-strong bg-accent-soft text-accent-text"
                    : "border-border bg-surface text-fg-muted hover:bg-elevated hover:text-fg-primary"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </section>

      {!loading && displayed.length > 0 && (
        <p className="text-sm text-fg-muted" role="status" aria-live="polite">
          共 <span className="font-semibold tabular-nums text-fg-primary">{displayed.length}</span> 部廢止法規
        </p>
      )}

      {loading ? (
        <ListPageSkeleton rows={5} showHeader={false} showFilters={false} />
      ) : displayed.length === 0 ? (
        <SmartEmptyState
          reason={search.trim() || category !== "all" ? "filtered" : "none"}
          subject="廢止法規"
          onClearFilters={() => {
            setSearch("");
            setCategory("all");
          }}
          message={
            search.trim() || category !== "all"
              ? undefined
              : "尚未有任何廢止記錄，所有現行法規仍有效"
          }
        />
      ) : (
        <ul className="m-0 list-none space-y-3 p-0">
          {displayed.map((reg) => (
            <li key={reg.id}>
              <Link
                href={regulationHref(reg)}
                className="card card-hover group grid min-w-0 gap-4 p-4 no-underline transition-colors sm:p-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center"
              >
                <div className="min-w-0">
                  <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                    <h2 className="min-w-0 break-words text-sm font-semibold text-fg-primary group-hover:text-accent-text sm:text-base">
                      {reg.title}
                    </h2>
                    <RegulationCategoryBadge category={reg.category} />
                    <span className="badge shrink-0 border border-border bg-elevated text-fg-muted">
                      v{reg.version}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted md:justify-end md:text-right">
                  {reg.repealed_date && (
                    <span>廢止於 {new Date(reg.repealed_date).toLocaleDateString("zh-TW")}</span>
                  )}
                  {reg.published_at && (
                    <span className="text-fg-disabled">
                      原發布日：{new Date(reg.published_at).toLocaleDateString("zh-TW")}
                    </span>
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
