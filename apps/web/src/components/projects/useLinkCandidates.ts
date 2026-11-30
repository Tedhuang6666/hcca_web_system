"use client";
import { useEffect, useState } from "react";
import { announcementsApi, documentsApi, financeApi, shopApi, surveysApi } from "@/lib/api";

export type LinkCandidate = { targetType: string; id: string; title: string };

/** 各模組可連結的資料；沒有權限的來源直接略過，不擋住其他來源。 */
export function useLinkCandidates(enabled: boolean): LinkCandidate[] | null {
  const [candidates, setCandidates] = useState<LinkCandidate[] | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const safe = <T,>(promise: Promise<T>, fallback: T) => promise.catch(() => fallback);
    void (async () => {
      const [categories, surveys, announcements, documents, budgetNodes] = await Promise.all([
        safe(shopApi.listCategories(), []),
        safe(surveysApi.list(), []),
        safe(announcementsApi.list({ limit: 100 }), []),
        safe(documentsApi.list({ limit: "100" }), []),
        safe(loadBudgetNodes(), []),
      ]);
      if (cancelled) return;
      setCandidates([
        ...categories.map(item => ({ targetType: "product_category", id: item.id, title: item.name ?? "" })),
        ...surveys.map(item => ({ targetType: "survey", id: item.id, title: item.title })),
        ...announcements.map(item => ({ targetType: "announcement", id: item.id, title: item.title })),
        ...documents.map(item => ({
          targetType: "document",
          id: item.id,
          title: [item.serial_number, item.subject || item.title].filter(Boolean).join(" "),
        })),
        ...budgetNodes,
      ].filter(item => item.title));
    })();
    return () => { cancelled = true; };
  }, [enabled]);

  return candidates;
}

/** 只取最新帳本中各預算的第一層節點（活動層級）。 */
async function loadBudgetNodes(): Promise<LinkCandidate[]> {
  const ledgers = await financeApi.listLedgers();
  const ledger = ledgers[0];
  if (!ledger) return [];
  const budgets = await financeApi.listBudgets(ledger.id);
  const details = await Promise.all(budgets.slice(0, 5).map(budget => financeApi.getBudget(budget.id).catch(() => null)));
  return details.flatMap(detail => detail
    ? detail.nodes
      .filter(node => !node.parent_id)
      .map(node => ({ targetType: "budget_node", id: node.id, title: `${detail.name}｜${node.name}` }))
    : []);
}
