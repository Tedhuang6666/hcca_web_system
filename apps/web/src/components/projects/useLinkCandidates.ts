"use client";
import { useEffect, useState } from "react";
import { announcementsApi, apiErrorMessage, documentsApi, emailApi, financeApi, shopApi, surveysApi } from "@/lib/api";

export type LinkCandidate = { targetType: string; id: string; title: string };

export type LinkSources = {
  candidates: LinkCandidate[] | null;
  /** 載入失敗的類型與原因，例如模組關閉中或沒有權限。 */
  unavailable: Record<string, string>;
};

/** 各模組可連結的資料；某個來源失敗不擋住其他來源，但保留原因讓畫面說明。 */
export function useLinkCandidates(enabled: boolean): LinkSources {
  const [candidates, setCandidates] = useState<LinkCandidate[] | null>(null);
  const [unavailable, setUnavailable] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const failed: Record<string, string> = {};
    const safe = <T,>(type: string, promise: Promise<T>, fallback: T) => promise.catch((cause: unknown) => {
      failed[type] = apiErrorMessage(cause, "無法載入");
      return fallback;
    });
    void (async () => {
      const [categories, surveys, announcements, documents, messages, budgetNodes] = await Promise.all([
        safe("product_category", shopApi.listCategories(), []),
        safe("survey", surveysApi.list({ limit: 100 }), []),
        safe("announcement", announcementsApi.list({ limit: 100 }), []),
        safe("document", documentsApi.list({ limit: "100" }), []),
        safe("email_message", emailApi.listMessages({ limit: 100 }), []),
        safe("budget_node", loadBudgetNodes(), []),
      ]);
      if (cancelled) return;
      setUnavailable(failed);
      setCandidates([
        ...categories.map(item => ({ targetType: "product_category", id: item.id, title: item.name ?? "" })),
        ...surveys.map(item => ({ targetType: "survey", id: item.id, title: item.title })),
        ...announcements.map(item => ({ targetType: "announcement", id: item.id, title: item.title })),
        ...documents.map(item => ({
          targetType: "document",
          id: item.id,
          title: [item.serial_number, item.subject || item.title].filter(Boolean).join(" "),
        })),
        ...messages.map(item => ({ targetType: "email_message", id: item.id, title: item.subject })),
        ...budgetNodes,
      ].filter(item => item.title));
    })();
    return () => { cancelled = true; };
  }, [enabled]);

  return { candidates, unavailable };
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
