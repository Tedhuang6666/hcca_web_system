import { X } from "lucide-react";

import { money } from "@/lib/shop-class-orders";
import type { AssistedOrderDraftRow } from "@/components/shop/classOrderTypes";

type AssistedOrderDraftListProps = {
  rows: AssistedOrderDraftRow[];
  creating: boolean;
  hasCurrentComposerInput: boolean;
  onLoadDraft: (draft: AssistedOrderDraftRow) => void;
  onRemoveDraft: (id: string) => void;
};

export function AssistedOrderDraftList({
  rows,
  creating,
  hasCurrentComposerInput,
  onLoadDraft,
  onRemoveDraft,
}: AssistedOrderDraftListProps) {
  return (
    <>
      {rows.length > 0 && (
        <section
          aria-labelledby="assisted-drafts-heading"
          className="mt-4 overflow-hidden rounded-md border border-[var(--border)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-3">
            <div className="min-w-0">
              <h3
                id="assisted-drafts-heading"
                className="wrap-break-word text-sm font-semibold text-[var(--text-primary)]"
              >
                待送出登記 · {rows.length} 位同學
              </h3>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                {rows.reduce((count, row) => count + row.items.length, 0)} 項商品 · 各分類小計分開計算
              </p>
            </div>
            <strong className="text-sm tabular-nums text-[var(--primary-text)]">
              合計 {money(rows.reduce((total, row) => total + row.subtotal, 0))}
            </strong>
          </div>

          <div className="divide-y divide-[var(--border)] lg:hidden">
            {rows.map((row) => (
              <article key={row.id} className="space-y-2 px-3 py-3">
                <div className="flex items-start justify-between gap-3">
                  <strong className="min-w-0 wrap-break-word text-sm text-[var(--text-primary)]">
                    {row.student_name}
                  </strong>
                  <strong className="shrink-0 text-sm tabular-nums text-[var(--text-primary)]">
                    {money(row.subtotal)}
                  </strong>
                </div>
                <div className="space-y-1 text-xs text-[var(--text-secondary)]">
                  {row.items.map((item) => (
                    <p key={item.id} className="break-words">
                      {item.product_name}{item.option_label ? ` · ${item.option_label}` : ""} × {item.quantity}
                    </p>
                  ))}
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-[var(--text-muted)]">
                  {row.category_totals.map((category) => (
                    <span key={category.key}>{category.label} {money(category.amount)}</span>
                  ))}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => onLoadDraft(row)}
                    disabled={creating || hasCurrentComposerInput}
                    className="btn btn-ghost min-h-11 flex-1 text-xs disabled:opacity-50"
                  >
                    載入編輯
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveDraft(row.id)}
                    disabled={creating}
                    className="btn btn-ghost min-h-11 min-w-11 text-xs disabled:opacity-50"
                    aria-label={`移除${row.student_name}的待送出登記`}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              </article>
            ))}
          </div>

          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full min-w-[860px] text-sm" aria-label="待送出的班級代訂清單">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--bg-elevated)]">
                  {["同學", "商品品項", "分類小計", "商品小計", "操作"].map((heading) => (
                    <th
                      key={heading}
                      scope="col"
                      className="px-3 py-2 text-left text-xs font-semibold text-[var(--text-muted)]"
                    >
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b border-[var(--border)] last:border-b-0">
                    <th
                      scope="row"
                      className="wrap-break-word px-3 py-3 text-left text-sm font-medium text-[var(--text-primary)]"
                    >
                      {row.student_name}
                    </th>
                    <td className="max-w-sm px-3 py-3 text-xs text-[var(--text-secondary)]">
                      <ul className="space-y-1">
                        {row.items.map((item) => (
                          <li key={item.id} className="break-words">
                            {item.product_name}{item.option_label ? ` · ${item.option_label}` : ""} × {item.quantity}
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className="px-3 py-3 text-xs tabular-nums text-[var(--text-secondary)]">
                      <div className="space-y-1">
                        {row.category_totals.map((category) => (
                          <p key={category.key}>{category.label} · {money(category.amount)}</p>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-3 font-semibold tabular-nums text-[var(--text-primary)]">
                      {money(row.subtotal)}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => onLoadDraft(row)}
                          disabled={creating || hasCurrentComposerInput}
                          className="min-h-11 rounded-md border border-[var(--border)] px-2 text-xs text-[var(--primary-text)] disabled:opacity-50"
                        >
                          載入編輯
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveDraft(row.id)}
                          disabled={creating}
                          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-[var(--border)] text-[var(--danger)] disabled:opacity-50"
                          aria-label={`移除${row.student_name}的待送出登記`}
                        >
                          <X size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
