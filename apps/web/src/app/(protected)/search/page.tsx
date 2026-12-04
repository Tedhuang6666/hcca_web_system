"use client";
import { useState, useEffect, useMemo, Suspense } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { toast } from "sonner";
import { Search as SearchIcon, FileText, Scale, Megaphone } from "lucide-react";
import { searchApi, apiErrorMessage } from "@/lib/api";
import type { SearchResultOut } from "@/lib/types";
import { ListPageSkeleton } from "@/components/ui/Skeleton";
import SmartEmptyState from "@/components/ui/SmartEmptyState";
import TabBar from "@/components/ui/TabBar";

type Kind = "all" | "document" | "regulation" | "announcement";

const KIND_META: Record<Exclude<Kind, "all">, {
  label: string;
  Icon: React.ComponentType<{ size: number; "aria-hidden"?: boolean }>;
  iconClass: string;
  badgeClass: string;
}> = {
  document: {
    label: "公文",
    Icon: FileText,
    iconClass: "text-[var(--primary-text)]",
    badgeClass: "border-[var(--border)] bg-[var(--primary-dim)] text-[var(--primary-text)]",
  },
  regulation: {
    label: "法規",
    Icon: Scale,
    iconClass: "text-[var(--warning)]",
    badgeClass: "border-[var(--warning-border)] bg-[var(--warning-dim)] text-[var(--warning)]",
  },
  announcement: {
    label: "公告",
    Icon: Megaphone,
    iconClass: "text-[var(--info)]",
    badgeClass: "border-[var(--info-border)] bg-[var(--info-dim)] text-[var(--info)]",
  },
};

const TABS: { key: Kind; label: string }[] = [
  { key: "all",          label: "全部" },
  { key: "document",     label: "公文" },
  { key: "regulation",   label: "法規" },
  { key: "announcement", label: "公告" },
];

function SearchInner() {
  const params = useSearchParams();
  const router = useRouter();
  const initialQ = params.get("q") ?? "";
  const initialTab = (params.get("kind") as Kind) ?? "all";

  const [q, setQ] = useState(initialQ);
  const [activeQ, setActiveQ] = useState(initialQ);
  const [tab, setTab] = useState<Kind>(initialTab);
  const [results, setResults] = useState<SearchResultOut[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    if (!activeQ.trim()) {
      setResults([]);
      setSearched(false);
      return;
    }
    setLoading(true);
    setSearched(true);
    searchApi
      .global(activeQ.trim(), 30)
      .then(setResults)
      .catch((e) => toast.error(apiErrorMessage(e, "搜尋失敗")))
      .finally(() => setLoading(false));
  }, [activeQ]);

  // 同步 URL 以便分享 / 重新整理
  useEffect(() => {
    const next = new URLSearchParams();
    if (activeQ) next.set("q", activeQ);
    if (tab !== "all") next.set("kind", tab);
    const qs = next.toString();
    router.replace(qs ? `/search?${qs}` : "/search", { scroll: false });
  }, [activeQ, tab, router]);

  const filtered = useMemo(
    () => (tab === "all" ? results : results.filter((r) => r.kind === tab)),
    [results, tab],
  );

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: results.length };
    for (const r of results) c[r.kind] = (c[r.kind] ?? 0) + 1;
    return c;
  }, [results]);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight text-fg-primary sm:text-3xl">
          全域搜尋
        </h1>
        <p className="max-w-2xl text-sm leading-6 text-fg-muted">
          一次搜尋公文、法規與公告，選擇分類可快速縮小結果範圍。
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setActiveQ(q);
        }}
        className="card flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:p-4"
      >
        <div className="relative min-w-0 flex-1">
          <SearchIcon
            size={18}
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-muted"
          />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="輸入關鍵字…例如「會議紀錄」「人事 2026」"
            className="input min-h-11 w-full pl-10"
            aria-label="全域搜尋"
            autoFocus
          />
        </div>
        <button
          type="submit"
          className="btn btn-primary min-h-11 w-full px-5 sm:w-auto"
          disabled={!q.trim() || loading}
        >
          {loading ? "搜尋中…" : "搜尋"}
        </button>
      </form>

      {searched && (
        <TabBar
          label="搜尋分類"
          items={TABS.map(({ key, label }) => {
            const count = counts[key] ?? 0;
            return {
              key,
              label,
              meta: count > 0 ? <span className="text-xs opacity-70">({count})</span> : undefined,
            };
          })}
          value={tab}
          onChange={setTab}
        />
      )}

      <div key={tab} className="tab-panel-transition">
        {loading ? (
          <ListPageSkeleton rows={5} showHeader={false} showFilters={false} />
        ) : !searched ? (
          <div className="card flex flex-col items-center gap-3 px-4 py-12 text-center sm:py-16">
            <span className="grid size-12 place-items-center rounded-full bg-[var(--bg-hover)]">
              <SearchIcon size={22} aria-hidden className="text-fg-disabled" />
            </span>
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-fg-primary">準備好開始搜尋了嗎？</h2>
              <p className="text-sm text-fg-muted">輸入關鍵字，即可查找校內公文、法規與公告。</p>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <SmartEmptyState
            reason="filtered"
            subject="結果"
            message={`找不到符合「${activeQ}」的${tab === "all" ? "" : KIND_META[tab as Exclude<Kind, "all">].label}結果，試試其他關鍵字`}
            onClearFilters={() => setTab("all")}
          />
        ) : (
          <ul className="space-y-2 list-none p-0 m-0">
            {filtered.map((r) => {
              const meta = KIND_META[r.kind as Exclude<Kind, "all">];
              const Icon = meta?.Icon ?? FileText;
              return (
                <li key={`${r.kind}-${r.id}`}>
                  <Link
                    href={r.href}
                    className="card card-hover group flex items-start gap-3 p-3 text-inherit no-underline sm:gap-4 sm:p-4"
                  >
                    <span
                      className={`grid size-10 shrink-0 place-items-center rounded-lg bg-[var(--bg-hover)] ${meta?.iconClass ?? "text-fg-muted"}`}
                    >
                      <Icon size={16} aria-hidden />
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <h3 className="break-words text-sm font-semibold text-fg-primary group-hover:text-accent-text">
                          {r.title}
                        </h3>
                        {r.summary && (
                          <p className="mt-1 line-clamp-2 break-words text-xs leading-5 text-fg-muted">
                            {r.summary}
                          </p>
                        )}
                      </div>
                      {meta && (
                        <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium ${meta.badgeClass}`}>
                          {meta.label}
                        </span>
                      )}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<ListPageSkeleton rows={5} />}>
      <SearchInner />
    </Suspense>
  );
}
