"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Info, Lock, RefreshCcw, Search } from "lucide-react";
import { toast } from "sonner";

import { usePermissions } from "@/hooks/usePermissions";
import Modal from "@/components/ui/Modal";
import { trashApi, type TrashEntry, apiErrorMessage } from "@/lib/api";

const DAYS_OPTIONS = [1, 3, 7, 14, 30, 90];

export default function TrashPage() {
  const { isAdmin } = usePermissions();
  const [rows, setRows] = useState<TrashEntry[]>([]);
  const [days, setDays] = useState(7);
  const [entityType, setEntityType] = useState("");
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<TrashEntry | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const items = await trashApi.list({
        days,
        entity_type: entityType.trim() || undefined,
        limit: 200,
      });
      setRows(items);
    } catch (e) {
      toast.error(apiErrorMessage(e, "讀取失敗"));
    } finally {
      setLoading(false);
    }
  }, [days, entityType]);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);

  if (!isAdmin) {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <section className="card flex flex-col items-center gap-3 p-6 text-center sm:p-8">
          <span className="grid size-12 place-items-center rounded-full bg-[var(--danger-dim)]">
            <Lock className="text-[var(--danger)]" size={22} aria-hidden />
          </span>
          <div className="space-y-1">
            <h1 className="text-xl font-semibold text-[var(--text-primary)]">
              需要超級管理員權限
            </h1>
            <p className="text-sm text-[var(--text-muted)]">請使用管理員帳號存取刪除紀錄。</p>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-5 sm:px-6 sm:py-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-3xl">
            誤刪救援
          </h1>
          <p className="max-w-3xl text-sm leading-6 text-[var(--text-muted)]">
            查看最近的刪除紀錄；還原資料請提供事件詳情給工程師處理。
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="btn btn-ghost min-h-11 w-full sm:w-auto"
          disabled={loading}
        >
          <RefreshCcw size={16} aria-hidden />
          {loading ? "讀取中…" : "重新整理"}
        </button>
      </header>

      <section className="card grid gap-3 p-3 sm:grid-cols-2 sm:p-4 lg:grid-cols-[8rem_minmax(0,1fr)_auto] lg:items-end">
        <label className="flex min-w-0 flex-col gap-1.5 text-xs">
          <span className="text-[var(--text-secondary)]">時間範圍</span>
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="input min-h-11 w-full">
            {DAYS_OPTIONS.map((d) => (
              <option key={d} value={d}>
                過去 {d} 天
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-xs">
          <span className="text-[var(--text-secondary)]">資源類型（選填）</span>
          <input
            type="text"
            value={entityType}
            onChange={(e) => setEntityType(e.target.value)}
            placeholder="例如 document、announcement、org"
            className="input min-h-11 w-full"
          />
        </label>
        <button
          type="button"
          onClick={load}
          className="btn btn-primary min-h-11 w-full sm:col-span-2 lg:col-span-1 lg:w-auto"
          disabled={loading}
        >
          <Search size={16} aria-hidden />
          查詢
        </button>
      </section>

      <div
        className="flex items-start gap-2 rounded-xl border border-[var(--border)] bg-[var(--info-dim,var(--bg-surface))] px-4 py-3 text-sm text-[var(--text-secondary)]"
        role="note"
      >
        <Info size={16} aria-hidden className="mt-0.5 shrink-0 text-[var(--info)]" />
        <span className="leading-6">
          此清單依刪除類操作篩選稽核紀錄，系統不提供直接還原功能。
        </span>
      </div>

      <section className="card overflow-hidden" aria-busy={loading}>
        {rows.length === 0 ? (
          <p className="px-4 py-12 text-center text-sm text-[var(--text-muted)]" role="status">
            {loading ? "正在讀取刪除紀錄…" : "無符合的刪除事件。"}
          </p>
        ) : (
          <>
          <div
            className="hidden max-w-full overflow-x-auto overscroll-x-contain md:block"
            role="region"
            aria-label="刪除紀錄清單，可左右捲動"
            tabIndex={0}
          >
            <table className="w-full min-w-[48rem] text-xs">
              <thead className="text-[var(--text-secondary)]">
                <tr className="border-b border-[var(--border)] bg-[var(--bg-base)]">
                  <th scope="col" className="px-3 py-3 text-left">時間</th>
                  <th scope="col" className="px-3 py-3 text-left">資源</th>
                  <th scope="col" className="px-3 py-3 text-left">動作</th>
                  <th scope="col" className="px-3 py-3 text-left">操作者</th>
                  <th scope="col" className="px-3 py-3 text-left">摘要</th>
                  <th scope="col" className="px-3 py-3 text-right">詳情</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.audit_id} className="border-b border-[var(--border)] last:border-0">
                    <td className="whitespace-nowrap px-3 py-3">
                      {new Date(r.created_at).toLocaleString()}
                    </td>
                    <td className="px-3 py-3">
                      <code>{r.entity_type}</code>
                      <span className="ml-1 text-xs text-[var(--text-muted)]">
                        {r.entity_id.slice(0, 8)}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <code className="rounded bg-[var(--bg-base)] px-1.5 py-1 text-xs">
                        {r.action}
                      </code>
                    </td>
                    <td className="px-3 py-3 text-[var(--text-secondary)]">
                      {r.actor_email ?? <span className="text-[var(--text-muted)]">—</span>}
                    </td>
                    <td className="max-w-xs break-words px-3 py-3 text-[var(--text-secondary)]">
                      {r.summary ?? "—"}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setSelected(r)}
                        className="btn-sm btn-ghost min-h-11 min-w-11"
                      >
                        展開
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="list-none space-y-3 p-3 md:hidden" aria-label="刪除紀錄清單">
            {rows.map((r) => (
              <li key={r.audit_id}>
                <article className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <time className="block text-xs text-[var(--text-muted)]">
                        {new Date(r.created_at).toLocaleString()}
                      </time>
                      <code className="inline-block max-w-full break-all text-sm text-[var(--text-primary)]">
                        {r.entity_type}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelected(r)}
                      className="btn-sm btn-ghost min-h-11 shrink-0 px-3"
                    >
                      詳情
                    </button>
                  </div>
                  <dl className="mt-4 grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
                    <dt className="text-[var(--text-muted)]">資源 ID</dt>
                    <dd className="min-w-0 break-all text-[var(--text-secondary)]">{r.entity_id}</dd>
                    <dt className="text-[var(--text-muted)]">動作</dt>
                    <dd className="min-w-0 break-all">
                      <code className="rounded bg-[var(--bg-base)] px-1.5 py-1">{r.action}</code>
                    </dd>
                    <dt className="text-[var(--text-muted)]">操作者</dt>
                    <dd className="min-w-0 break-all text-[var(--text-secondary)]">
                      {r.actor_email ?? "—"}
                    </dd>
                    <dt className="text-[var(--text-muted)]">摘要</dt>
                    <dd className="min-w-0 break-words text-[var(--text-secondary)]">
                      {r.summary ?? "—"}
                    </dd>
                  </dl>
                </article>
              </li>
            ))}
          </ul>
          </>
        )}
      </section>

      {selected && (
        <Modal
          title="事件詳情"
          size="3xl"
          onClose={() => setSelected(null)}
          footer={
            <button type="button" className="btn btn-ghost" onClick={() => setSelected(null)}>
              關閉
            </button>
          }>
          <dl className="grid grid-cols-[minmax(5rem,auto)_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs sm:grid-cols-[6rem_minmax(0,1fr)]">
            <dt className="text-[var(--text-secondary)]">時間</dt>
            <dd className="min-w-0 break-words">
              {new Date(selected.created_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}
            </dd>
            <dt className="text-[var(--text-secondary)]">資源</dt>
            <dd className="min-w-0 break-all">
              <code>{selected.entity_type}</code> · <code>{selected.entity_id}</code>
            </dd>
            <dt className="text-[var(--text-secondary)]">動作</dt>
            <dd className="min-w-0 break-all">
              <code>{selected.action}</code>
            </dd>
            <dt className="text-[var(--text-secondary)]">操作者</dt>
            <dd className="min-w-0 break-all">{selected.actor_email ?? "—"}</dd>
            <dt className="text-[var(--text-secondary)]">摘要</dt>
            <dd className="min-w-0 break-words">{selected.summary ?? "—"}</dd>
          </dl>
          <div className="mt-3">
            <div className="text-xs text-[var(--text-secondary)]">meta（提供給工程師還原時用）</div>
            <pre className="mt-1 max-h-72 overflow-auto rounded bg-[var(--bg-base)] p-2 text-xs text-[var(--text-muted)]">
              {JSON.stringify(selected.meta, null, 2)}
            </pre>
          </div>
          <div
            className="mt-3 flex items-start gap-2 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-dim)] px-3 py-2 text-sm text-[var(--warning)]"
            role="note"
          >
            <AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0" />
            <span className="leading-6">
              還原請提供 entity_type、entity_id、meta 給工程師。
            </span>
          </div>
        </Modal>
      )}
    </main>
  );
}
