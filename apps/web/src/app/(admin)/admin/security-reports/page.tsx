"use client";

import { useCallback, useEffect, useState } from "react";
import { Lock, RefreshCcw, Save, ShieldAlert } from "lucide-react";
import { toast } from "sonner";

import { apiErrorMessage, securityReportsApi } from "@/lib/api";
import type {
  SecurityReportOut,
  SecurityReportSeverity,
  SecurityReportStatus,
} from "@/lib/types";
import { usePermissions } from "@/hooks/usePermissions";

const KIND_LABELS: Record<string, string> = {
  vulnerability: "安全漏洞",
  bug: "功能錯誤",
  other: "其他問題",
};

const SEVERITY_LABELS: Record<SecurityReportSeverity, string> = {
  low: "低",
  medium: "中",
  high: "高",
  critical: "重大",
};

const STATUS_LABELS: Record<SecurityReportStatus, string> = {
  new: "待處理",
  triaged: "已分類",
  resolved: "已解決",
  closed: "已關閉",
};

const SEVERITY_STYLE: Record<SecurityReportSeverity, string> = {
  low: "text-[var(--text-muted)]",
  medium: "text-[var(--warning)]",
  high: "text-[var(--danger)]",
  critical: "text-[var(--danger)] font-semibold",
};

function formatDate(value: string): string {
  return new Date(value).toLocaleString("zh-TW", { hour12: false });
}

export default function SecurityReportsPage() {
  const { can, isReady } = usePermissions();
  const canManage = can("site:manage");
  const [reports, setReports] = useState<SecurityReportOut[]>([]);
  const [filter, setFilter] = useState<SecurityReportStatus | "">("");
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, { status: SecurityReportStatus; note: string }>>(
    {},
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await securityReportsApi.adminList(filter);
      setReports(next);
      setDrafts(
        Object.fromEntries(
          next.map((report) => [
            report.id,
            { status: report.status, note: report.resolution_note ?? "" },
          ]),
        ),
      );
    } catch (error) {
      toast.error(apiErrorMessage(error, "讀取網站回報失敗"));
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    if (canManage) void load();
  }, [canManage, load]);

  async function save(report: SecurityReportOut) {
    const draft = drafts[report.id];
    if (!draft) return;
    try {
      const updated = await securityReportsApi.adminUpdate(report.id, {
        status: draft.status,
        resolution_note: draft.note.trim() || null,
      });
      setReports((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      toast.success("已更新回報狀態");
    } catch (error) {
      toast.error(apiErrorMessage(error, "更新失敗"));
    }
  }

  if (!isReady) {
    return <div className="mx-auto max-w-5xl p-6 text-sm">載入中…</div>;
  }

  if (!canManage) {
    return (
      <div className="mx-auto max-w-3xl p-6">
        <section className="card p-8 text-center">
          <Lock className="mx-auto mb-3 text-[var(--danger)]" size={32} aria-hidden />
          <h1 className="text-xl font-semibold">需要網站管理權限</h1>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <ShieldAlert size={20} aria-hidden />
            網站回報
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="input"
            value={filter}
            onChange={(event) => setFilter(event.target.value as SecurityReportStatus | "")}
            aria-label="篩選狀態"
          >
            <option value="">全部狀態</option>
            {Object.entries(STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-secondary" onClick={() => void load()}>
            <RefreshCcw size={16} aria-hidden />
            重新整理
          </button>
        </div>
      </header>

      {loading ? (
        <p className="text-sm text-[var(--text-muted)]">載入中…</p>
      ) : reports.length === 0 ? (
        <section className="card p-8 text-center text-sm text-[var(--text-muted)]">
          目前沒有回報。
        </section>
      ) : (
        <div className="space-y-3">
          {reports.map((report) => {
            const draft = drafts[report.id] ?? {
              status: report.status,
              note: report.resolution_note ?? "",
            };
            return (
              <article key={report.id} className="card space-y-4 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                      <span className="font-mono">{report.reference_code}</span>
                      <span>{formatDate(report.created_at)}</span>
                      <span>{KIND_LABELS[report.kind] ?? report.kind}</span>
                      <span className={SEVERITY_STYLE[report.severity]}>
                        {SEVERITY_LABELS[report.severity] ?? report.severity}
                      </span>
                      <span>{STATUS_LABELS[report.status] ?? report.status}</span>
                    </div>
                    <h2 className="mt-1 text-base font-semibold">{report.title}</h2>
                  </div>
                </div>

                <div className="space-y-2 text-sm leading-7">
                  <p className="whitespace-pre-wrap">{report.description}</p>
                  {report.steps_to_reproduce ? (
                    <details>
                      <summary className="cursor-pointer text-xs font-semibold text-[var(--text-secondary)]">
                        重現步驟
                      </summary>
                      <p className="mt-1 whitespace-pre-wrap text-[var(--text-secondary)]">
                        {report.steps_to_reproduce}
                      </p>
                    </details>
                  ) : null}
                  {report.page_url ? (
                    <p className="break-all text-xs text-[var(--text-muted)]">
                      頁面：{report.page_url}
                    </p>
                  ) : null}
                  {report.contact_name || report.contact_email ? (
                    <p className="text-xs text-[var(--text-muted)]">
                      聯絡：
                      {[report.contact_name, report.contact_email].filter(Boolean).join("／")}
                    </p>
                  ) : null}
                </div>

                <div className="grid gap-3 border-t pt-4 sm:grid-cols-[10rem_1fr_auto]">
                  <select
                    className="input"
                    value={draft.status}
                    onChange={(event) =>
                      setDrafts((current) => ({
                        ...current,
                        [report.id]: {
                          ...draft,
                          status: event.target.value as SecurityReportStatus,
                        },
                      }))
                    }
                    aria-label="處理狀態"
                  >
                    {Object.entries(STATUS_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <input
                    className="input"
                    value={draft.note}
                    onChange={(event) =>
                      setDrafts((current) => ({
                        ...current,
                        [report.id]: { ...draft, note: event.target.value },
                      }))
                    }
                    placeholder="處理備註"
                    maxLength={5000}
                    aria-label="處理備註"
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void save(report)}
                  >
                    <Save size={16} aria-hidden />
                    儲存
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
