"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type {
  ArticleType,
  RegulationArticleOut,
  RegulationRevisionOut,
} from "@/lib/types";
import {
  ARTICLE_TYPE_LABEL,
  buildArticleDisplayRows as buildDisplayRowsFn,
} from "@/lib/regulationStructure";
import { formatRevisionDate } from "@/lib/regulationHistory";

import { LawArticleRow } from "./LawArticleRow";

export type Tab = "content" | "history" | "revisions";

export function isTab(value: string | null): value is Tab {
  return value === "content" || value === "history" || value === "revisions";
}

type ArticleDisplayRow = {
  article: RegulationArticleOut;
  displayLabel: string;
  hiddenByChapter: boolean;
};

type RevisionSnapshotArticle = {
  id: string;
  article_type: ArticleType;
  title: string;
  content: string | null;
  legal_number?: string | null;
};

export function buildArticleDisplayRows(
  articles: RegulationArticleOut[],
  chapterCollapsedMap: Record<string, boolean>,
): ArticleDisplayRow[] {
  return buildDisplayRowsFn(articles, chapterCollapsedMap) as ArticleDisplayRow[];
}

function parseRevisionArticleSnapshot(snapshot: string | null | undefined): RevisionSnapshotArticle[] {
  if (!snapshot) return [];
  try {
    const parsed = JSON.parse(snapshot) as RevisionSnapshotArticle[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const PROSE = "prose max-w-none";

// ── 條文列（thin wrapper，沿用 LawArticleRow 視覺）────────────────────────────

export function ArticleRow({
  article,
  displayLabel,
  hidden = false,
  chapterCollapsed = false,
  onToggleChapter,
  shareUrl,
  onCopyLink,
  showTopDivider = true,
  highlighted = false,
  onClearHighlight,
}: {
  article: RegulationArticleOut;
  displayLabel: string;
  hidden?: boolean;
  chapterCollapsed?: boolean;
  onToggleChapter?: (() => void) | null;
  shareUrl?: string;
  onCopyLink?: (url: string) => void;
  showTopDivider?: boolean;
  highlighted?: boolean;
  onClearHighlight?: () => void;
}) {
  return (
    <LawArticleRow
      article={article}
      badge={displayLabel}
      chapterCollapsed={chapterCollapsed}
      hiddenByChapter={hidden}
      onToggleChapter={onToggleChapter ?? undefined}
      shareUrl={shareUrl}
      onCopyLink={onCopyLink}
      showTopDivider={showTopDivider}
      highlighted={highlighted}
      onClearHighlight={onClearHighlight}
    />
  );
}

// ── 修訂歷程卡 ────────────────────────────────────────────────────────────────

export function RevisionCard({
  rev, prevRev, currentRev, onDiff,
}: {
  rev: RegulationRevisionOut;
  prevRev: RegulationRevisionOut | null;
  currentRev: RegulationRevisionOut | null;
  onDiff: (a: RegulationRevisionOut, b: RegulationRevisionOut | null) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const isLatest = !currentRev || rev.id === currentRev.id;
  const snapshotArticles = useMemo(
    () => parseRevisionArticleSnapshot(rev.article_snapshot),
    [rev.article_snapshot],
  );

  return (
    <div className="card p-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-start">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full border border-border-strong! bg-accent-soft! text-xs font-bold text-accent-text!">
            v{rev.version}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="break-words text-sm font-medium text-fg-primary!">{rev.change_brief}</span>
              {rev.is_total_amendment && (
                <span className="rounded border border-warning-border! bg-warning-soft! px-1.5 py-0.5 text-xs text-warning!">
                  全文修訂
                </span>
              )}
              {isLatest && (
                <span className="rounded border border-[var(--success-border)] bg-success-soft! px-1.5 py-0.5 text-xs text-success!">
                  最新版本
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-fg-muted!">
              {formatRevisionDate(rev)}
            </p>
            {rev.published_document_id && (
              <div className="mt-1 flex flex-col items-start gap-0.5 text-xs">
                <Link
                  href={`/documents/${rev.published_document_id}`}
                  className="inline-flex text-accent-text! transition-opacity hover:opacity-80"
                >
                  查看公布公文 →
                </Link>
                {rev.published_document_summary?.trim() && (
                  <span className="whitespace-pre-wrap break-words text-fg-muted!">
                    摘要：{rev.published_document_summary}
                  </span>
                )}
              </div>
            )}
            {rev.resolution_link && (
              <a href={rev.resolution_link} target="_blank" rel="noopener noreferrer"
                className="mt-1.5 inline-flex items-center gap-1 rounded border border-border-strong! bg-accent-soft! px-2 py-0.5 text-xs text-accent-text! transition-opacity hover:opacity-80">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                </svg>
                查看決議文<span className="sr-only">（另開分頁）</span>
              </a>
            )}
          </div>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 md:w-auto md:flex-shrink-0 md:flex-col md:items-end">
          {rev.content_snapshot && prevRev?.content_snapshot && (
            <button onClick={() => onDiff(prevRev, rev)}
              className="min-h-11 flex-1 rounded-lg border border-border! px-2.5 py-1 text-xs text-fg-secondary! transition-opacity hover:opacity-80 md:flex-none">
              ↔ 與前版比較
            </button>
          )}
          {rev.content_snapshot && currentRev && !isLatest && (
            <button onClick={() => onDiff(rev, currentRev)}
              className="min-h-11 flex-1 rounded-lg border border-border! px-2.5 py-1 text-xs text-fg-secondary! transition-opacity hover:opacity-80 md:flex-none">
              ↔ 與最新版比較
            </button>
          )}
          {rev.content_snapshot && (
            <button onClick={() => setExpanded(p => !p)}
              className="min-h-11 flex-1 rounded-lg border border-border-strong! bg-accent-soft! px-2.5 py-1 text-xs text-accent-text! transition-opacity hover:opacity-80 md:flex-none">
              {expanded ? "▲ 收起" : "▼ 查看快照"}
            </button>
          )}
        </div>
      </div>
      {expanded && (snapshotArticles.length > 0 || rev.content_snapshot) && (
        <div
          className="mt-3 max-h-72 space-y-2 overflow-y-auto border-t border-border! pt-3"
        >
          {snapshotArticles.length > 0 ? snapshotArticles.map((article) => {
            const label = article.article_type === "article"
              ? `第 ${article.legal_number ?? "?"} 條`
              : article.legal_number
                ? `${article.legal_number} ${ARTICLE_TYPE_LABEL[article.article_type] ?? article.article_type}`
                : `${ARTICLE_TYPE_LABEL[article.article_type] ?? article.article_type} ${article.title ?? ""}`.trim();
            return (
              <article
                key={article.id}
                className="rounded-xl border border-border! bg-elevated! p-3"
              >
                <p className="mb-1 text-xs font-semibold text-fg-primary!">
                  {label}
                </p>
                {article.title && article.article_type !== "article" && (
                  <p className="mb-1 break-words text-xs text-fg-primary!">{article.title}</p>
                )}
                <p className="break-words whitespace-pre-wrap text-xs leading-6 text-fg-secondary!">
                  {article.content || "（此條當時無文字內容）"}
                </p>
              </article>
            );
          }) : (
            <pre
              className="rounded-xl border border-border! bg-elevated! p-4 font-mono text-xs whitespace-pre-wrap break-words text-fg-secondary!"
            >
              {rev.content_snapshot}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
