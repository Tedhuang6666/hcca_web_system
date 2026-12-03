"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { usePermissions } from "@/hooks/usePermissions";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { LoadingState } from "@/components/ui/LoadingState";
import BudgetExpenseRegister from "./BudgetExpenseRegister";
import BudgetConsolidatedTable from "./BudgetConsolidatedTable";
import BudgetIncomeRegister from "./BudgetIncomeRegister";
import LinkToProjectAction from "@/components/projects/LinkToProjectAction";
import { financeApi } from "@/lib/api";
import type {
  BudgetOrderCategoryLinksOut,
  FinanceBudget,
  FinanceBudgetDetail,
  FinanceBudgetNode,
  OrgRead,
  PeriodOut,
} from "@/lib/types";

type Props = {
  ledgerId: string;
  periods: PeriodOut[];
  orgs: OrgRead[];
  canManage: boolean;
  canPublish: boolean;
  canRecordExpense: boolean;
  canRecordIncome: boolean;
};

export default function BudgetWorkspace({ ledgerId, periods, orgs, canManage, canPublish, canRecordExpense, canRecordIncome }: Props) {
  const confirm = useConfirm();
  const { can } = usePermissions();
  const canViewShopOrders = can("shop:manage_orders") || can("shop:view_all")
    || can("shop:manage");
  const [budgets, setBudgets] = useState<FinanceBudget[]>([]);
  const [detail, setDetail] = useState<FinanceBudgetDetail | null>(null);
  const [orderCategoryLinks, setOrderCategoryLinks] = useState<BudgetOrderCategoryLinksOut | null>(null);
  const [orderCategoryDrafts, setOrderCategoryDrafts] = useState<Record<string, string[]>>({});
  const [loadingOrderCategoryLinks, setLoadingOrderCategoryLinks] = useState(false);
  const [savingOrderCategoryNode, setSavingOrderCategoryNode] = useState("");
  const [orderCategoryError, setOrderCategoryError] = useState("");
  const [orderCategoryRetryKey, setOrderCategoryRetryKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [periodId, setPeriodId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fullSnapshot, setFullSnapshot] = useState(true);
  const [importing, setImporting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [importResult, setImportResult] = useState<{ expenses: number; incomes: number; skipped: string[] } | null>(null);
  const [showRecords, setShowRecords] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadFormRef = useRef<HTMLFormElement>(null);
  const requestId = useRef(0);
  const invalidateRequests = useCallback(() => { ++requestId.current; }, []);

  const load = useCallback(async (selectedId?: string) => {
    const request = ++requestId.current;
    setLoading(true);
    setError("");
    try {
      const next = await financeApi.listBudgets(ledgerId);
      const selected = next.find((budget) => budget.id === selectedId) || next[0];
      const nextDetail = selected ? await financeApi.getBudget(selected.id) : null;
      if (request !== requestId.current) return;
      setBudgets(next);
      setDetail(nextDetail);
      if (selected) setPeriodId(selected.period_id);
    } catch (cause) {
      if (request === requestId.current) {
        setDetail(null);
        setError(cause instanceof Error ? cause.message : "無法載入預算，請重試");
        throw cause;
      }
    } finally { if (request === requestId.current) setLoading(false); }
  }, [ledgerId]);
  useEffect(() => {
    void load().catch(() => undefined);
    return invalidateRequests;
  }, [load, invalidateRequests]);
  useEffect(() => {
    const budgetId = detail?.id;
    if (!budgetId) {
      setOrderCategoryLinks(null);
      setOrderCategoryDrafts({});
      setLoadingOrderCategoryLinks(false);
      return;
    }
    let current = true;
    setLoadingOrderCategoryLinks(true);
    setOrderCategoryError("");
    void financeApi.getBudgetOrderCategoryLinks(budgetId).then((result) => {
      if (!current) return;
      setOrderCategoryLinks(result);
      setOrderCategoryDrafts(Object.fromEntries(
        result.mappings.map((mapping) => [mapping.node_id, mapping.category_ids]),
      ));
    }).catch((cause: unknown) => {
      if (current) {
        setOrderCategoryError(cause instanceof Error ? cause.message : "無法載入商品分類對應");
      }
    }).finally(() => {
      if (current) setLoadingOrderCategoryLinks(false);
    });
    return () => { current = false; };
  }, [detail?.id, orderCategoryRetryKey]);
  useEffect(() => {
    setPeriodId((current) => periods.some((period) => period.id === current && !period.is_closed)
      ? current : periods.find((period) => !period.is_closed)?.id || "");
  }, [periods]);

  const refreshDetail = async () => { await load(detail?.id); };
  const target = budgets.find((budget) => budget.period_id === periodId);
  const upload = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file || !periodId || importing) return;
    if (file.size > 10 * 1024 * 1024) { setError("預算檔不可超過 10 MB"); return; }
    setImporting(true);
    setError("");
    setImportResult(null);
    try {
      const result = await financeApi.importBudget(ledgerId, {
        file, period_id: periodId, name: target?.name || file.name.replace(/\.xlsx$/i, "").slice(0, 160),
        budget_id: target?.id, full_snapshot: fullSnapshot,
      });
      setImportResult({ expenses: result.allocations_created, incomes: result.income_items_created, skipped: result.skipped_rows });
      setFile(null);
      uploadFormRef.current?.reset();
      if (fileRef.current) fileRef.current.value = "";
      await load(result.budget.id);
      toast.success("預算已更新並公開");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "上傳失敗，請重試"); }
    finally { setImporting(false); }
  };
  const togglePublication = async () => {
    if (!detail || publishing) return;
    const accepted = await confirm({
      title: detail.is_public ? "停止公開這份預算？" : "公開這份預算？",
      description: detail.is_public ? "公開頁與收據連結將無法繼續查閱。" : "預算、實際收支與支出收據將開放查閱。",
      confirmLabel: detail.is_public ? "停止公開" : "公開資料",
    });
    if (!accepted) return;
    setPublishing(true);
    setError("");
    try { await financeApi.updateBudgetPublication(detail.id, !detail.is_public); await refreshDetail(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "公開設定失敗"); }
    finally { setPublishing(false); }
  };
  const handleQuickRegistration = useCallback(() => undefined, []);
  const period = periods.find((period) => period.id === detail?.period_id);
  const canWrite = !loading && !importing && !period?.is_closed;
  const categoryLinksByNode = new Map(
    (orderCategoryLinks?.mappings ?? []).map((mapping) => [mapping.node_id, mapping.category_ids]),
  );
  const categoryNames = new Map(
    (orderCategoryLinks?.categories ?? []).map((category) => [category.id, category.name]),
  );
  const saveOrderCategoryMapping = async (node: FinanceBudgetNode) => {
    if (!detail || savingOrderCategoryNode) return;
    const categoryIds = orderCategoryDrafts[node.id] ?? categoryLinksByNode.get(node.id) ?? [];
    setSavingOrderCategoryNode(node.id);
    setOrderCategoryError("");
    try {
      const saved = await financeApi.updateBudgetNodeOrderCategories(detail.id, node.id, {
        category_ids: categoryIds,
      });
      setOrderCategoryLinks((current) => current ? {
        ...current,
        mappings: [
          ...current.mappings.filter((mapping) => mapping.node_id !== node.id),
          ...(saved.category_ids.length ? [saved] : []),
        ],
      } : current);
      setOrderCategoryDrafts((current) => ({ ...current, [node.id]: saved.category_ids }));
      toast.success("商品分類對應已儲存");
    } catch (cause) {
      setOrderCategoryError(cause instanceof Error ? cause.message : "無法儲存商品分類對應");
    } finally {
      setSavingOrderCategoryNode("");
    }
  };

  return <section className="finance-budget" aria-label="預算管理" aria-busy={loading || importing}>
    <div className="finance-budget__toolbar">
      {budgets.length > 0 && <label>目前預算<select className="input" disabled={loading || importing} value={detail?.id || ""} onChange={(event) => { setShowRecords(false); setImportResult(null); void load(event.target.value).catch(() => undefined); }}>{budgets.map((budget) => <option key={budget.id} value={budget.id}>{budget.name}</option>)}</select></label>}
      {detail && (
        <div className="finance-simple__publication">
          <span>{detail.is_public ? "已公開" : "未公開"}</span>
          {detail.is_public && (
            <a className="btn btn-secondary" href={`/public/budgets/${detail.id}`} target="_blank" rel="noreferrer">
              查看公開頁 <ExternalLink size={14} aria-hidden="true" />
              <span className="sr-only">（另開分頁）</span>
            </a>
          )}
          {canPublish && <button className="btn btn-secondary" disabled={publishing || importing || loading} onClick={() => void togglePublication()}>{detail.is_public ? "停止公開" : "公開資料"}</button>}
        </div>
      )}
    </div>
    {canManage && periods.some((period) => !period.is_closed) && <details className="budget-workbook__import" open={uploadOpen || (!loading && !detail)} onToggle={(event) => setUploadOpen(event.currentTarget.open)}><summary>匯入已核准預算</summary><form ref={uploadFormRef} className="finance-simple__upload finance-budget__upload-form" onSubmit={(event) => void upload(event)}>
      <header className="finance-budget__upload-intro"><h2>更新公開預算</h2><p>這份預算已完成核准；匯入後會立即更新並公開，已登記的收支與收據會保留。</p></header>
      <label>會計期間<select className="input" required disabled={importing} value={periodId} onChange={(event) => setPeriodId(event.target.value)}><option value="">選擇期間</option>{periods.filter((period) => !period.is_closed).map((period) => <option key={period.id} value={period.id}>{period.name}</option>)}</select></label>
      <label>Excel 預算檔<input ref={fileRef} className="input" type="file" required disabled={importing} accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => { setFile(event.target.files?.[0] || null); setImportResult(null); }} /></label>
      <label>更新方式<select className="input" disabled={importing} value={fullSnapshot ? "full" : "additions"} onChange={(event) => setFullSnapshot(event.target.value === "full")}><option value="full">完整總表：取代目前預算</option><option value="additions">僅新增項目：累加預算</option></select></label>
      <div className="finance-budget__upload-footer">
        <div className="finance-budget__upload-notes">
          {target && <p>本次將更新「{target.name}」。</p>}
          {!fullSnapshot && <p className="finance-budget__upload-additions">只匯入尚未登記的新增項目；再次上傳同一檔案會重複累加。</p>}
        </div>
        <button className="btn btn-primary" disabled={loading || importing || !file || !periodId}>{importing ? "解析與更新中…" : "匯入並更新公開預算"}</button>
      </div>
    </form></details>}
    {error && <div className="finance-simple__error" role="alert"><p>{error}</p><button className="btn btn-secondary" onClick={() => void load(detail?.id).catch(() => undefined)}>重新載入</button></div>}
    {importResult && <div className="finance-simple__import-result" role="status"><p>已更新 {importResult.expenses} 筆支出預算、{importResult.incomes} 筆收入預算。</p>{importResult.skipped.length > 0 && <details><summary>有 {importResult.skipped.length} 列未匯入</summary><ul>{importResult.skipped.map((row) => <li key={row}>{row}</li>)}</ul></details>}</div>}
    {loading && !detail ? <LoadingState title="正在載入預算" compact plain /> : detail ? <div aria-busy={loading}>
      {period?.is_closed && <p role="status">此會計期間已關閉。</p>}
      {detail.nodes.some((node) => !node.parent_id) && <section aria-label="關聯活動" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-border! p-3">
        <p className="text-sm text-fg-muted!">把預算主項目關聯到活動，活動頁就能一起查看預算。</p>
        {detail.nodes.filter((node) => !node.parent_id).map((node) => <div key={node.id} className="flex items-center gap-2">
          <span className="text-sm font-medium">{node.name}</span>
          <LinkToProjectAction targetType="budget_node" targetId={node.id} />
        </div>)}
      </section>}
      {detail.nodes.length > 0 && <section aria-label="商品訂單分類對應" className="mb-4 rounded-lg border border-border! p-3 sm:p-4">
        <h2 className="text-base font-semibold text-fg-primary!">商品訂單分類對應</h2>
        {orderCategoryError && <div className="mt-2 flex flex-wrap items-center gap-3">
          <p className="text-sm text-danger!" role="alert">{orderCategoryError}</p>
          <button
            type="button"
            className="btn btn-ghost min-h-11"
            disabled={loadingOrderCategoryLinks}
            onClick={() => setOrderCategoryRetryKey((current) => current + 1)}
          >
            重新載入分類
          </button>
        </div>}
        {loadingOrderCategoryLinks ? <p className="mt-3 text-sm text-fg-muted!" role="status">載入分類中…</p> : (
          <ul className="mt-2 divide-y divide-border!">
            {detail.nodes.map((node) => {
              const mappedIds = categoryLinksByNode.get(node.id) ?? [];
              const draftIds = orderCategoryDrafts[node.id] ?? mappedIds;
              const mappedLabels = mappedIds.map((id) => categoryNames.get(id) ?? "已刪除分類");
              const changed = mappedIds.length !== draftIds.length
                || mappedIds.some((id) => !draftIds.includes(id));
              const nodePath = budgetNodePath(node, detail.nodes);
              return <li key={node.id} className="py-3 first:pt-1 last:pb-1">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="text-sm font-medium text-fg-primary!">{nodePath}</h3>
                    {mappedLabels.length ? (
                      <p className="mt-1 text-sm text-fg-secondary!">{mappedLabels.join("、")}</p>
                    ) : <p className="mt-1 text-sm text-fg-muted!">尚未對應商品分類</p>}
                  </div>
                  {canViewShopOrders && mappedIds.length > 0 && <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {mappedIds.map((id) => <Link
                      key={id}
                      className="min-h-11 inline-flex items-center text-sm font-medium text-primary-text! underline underline-offset-2"
                      href={`/shop/council-orders?category_id=${encodeURIComponent(id)}`}
                    >
                      查看{categoryNames.get(id) ?? "分類"}訂單
                    </Link>)}
                  </div>}
                </div>
                {canManage && <details className="mt-2">
                  <summary className="min-h-11 inline-flex cursor-pointer items-center text-sm font-medium text-primary-text! underline underline-offset-2">設定商品分類</summary>
                  <fieldset className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
                    <legend className="sr-only">{nodePath} 對應的商品分類</legend>
                    {(orderCategoryLinks?.categories ?? []).length ? orderCategoryLinks!.categories.map((category) => {
                      const assignedElsewhere = orderCategoryLinks?.mappings.some(
                        (mapping) => mapping.node_id !== node.id
                          && mapping.category_ids.includes(category.id),
                      ) ?? false;
                      return <label key={category.id} className="flex min-h-11 items-center gap-2 text-sm text-fg-primary!">
                        <input
                          type="checkbox"
                          checked={draftIds.includes(category.id)}
                          disabled={assignedElsewhere && !draftIds.includes(category.id)}
                          onChange={(event) => setOrderCategoryDrafts((current) => {
                            const selected = current[node.id] ?? mappedIds;
                            return {
                              ...current,
                              [node.id]: event.target.checked
                                ? selected.includes(category.id) ? selected : [...selected, category.id]
                                : selected.filter((id) => id !== category.id),
                            };
                          })}
                        />
                        <span>{category.name}{category.is_active ? "" : "（已停用）"}{assignedElsewhere ? "（已對應其他項目）" : ""}</span>
                      </label>
                    }) : <p className="text-sm text-fg-muted!">目前沒有可選商品分類。</p>}
                  </fieldset>
                  <button
                    type="button"
                    className="btn btn-secondary mt-2 min-h-11"
                    disabled={loading || importing || savingOrderCategoryNode !== "" || !changed}
                    onClick={() => void saveOrderCategoryMapping(node)}
                  >
                    {savingOrderCategoryNode === node.id ? "儲存中…" : "儲存分類對應"}
                  </button>
                </details>}
              </li>;
            })}
          </ul>
        )}
      </section>}
      <BudgetConsolidatedTable key={detail.id} detail={detail} canRecordIncome={canRecordIncome && canWrite} canRecordExpense={canRecordExpense && canWrite} disabled={loading || importing} renderItem={(row) => row.incomeItem ? (
        <BudgetIncomeRegister key={row.id} detail={detail} item={row.incomeItem} period={period} canRecord={canRecordIncome && canWrite} quickIncome={null} onQuickRegistrationHandled={handleQuickRegistration} onRecorded={refreshDetail} />
      ) : row.allocation ? (
        <BudgetExpenseRegister key={row.id} budgetId={detail.id} ledgerId={ledgerId} allocations={detail.allocations} currentPlan={detail.current_plan} nodes={detail.nodes} expenses={detail.expenses} selectedAllocation={row.allocation} period={period} orgs={orgs} canRecord={canRecordExpense && canWrite} quickNodeId={null} onQuickRegistrationHandled={handleQuickRegistration} isPublic={detail.is_public} onRecorded={refreshDetail} />
      ) : null} />
      <details className="budget-workbook__all-records" onToggle={(event) => setShowRecords(event.currentTarget.open)}>
        <summary>全部收支紀錄（{(detail.income_records?.length || 0) + detail.expenses.length} 筆）</summary>
        {showRecords && <>
          <BudgetIncomeRegister key={`income-${detail.id}`} detail={detail} period={period} canRecord={canRecordIncome && canWrite} quickIncome={null} onQuickRegistrationHandled={handleQuickRegistration} onRecorded={refreshDetail} />
          <BudgetExpenseRegister key={`expense-${detail.id}`} budgetId={detail.id} ledgerId={ledgerId} allocations={detail.allocations} currentPlan={detail.current_plan} nodes={detail.nodes} expenses={detail.expenses} orgs={orgs} period={period} canRecord={canRecordExpense && canWrite} quickNodeId={null} onQuickRegistrationHandled={handleQuickRegistration} isPublic={detail.is_public} onRecorded={refreshDetail} />
        </>}
      </details>
    </div> : !error && <p className="finance-simple__empty" role="status">{periods.length ? "尚未上傳預算。" : "建立會計期間後即可上傳預算。"}</p>}
  </section>;
}

function budgetNodePath(node: FinanceBudgetNode, nodes: FinanceBudgetNode[]) {
  const byId = new Map(nodes.map((item) => [item.id, item]));
  const path: string[] = [];
  const seen = new Set<string>();
  let current: FinanceBudgetNode | undefined = node;
  while (current && !seen.has(current.id)) {
    path.push(current.name);
    seen.add(current.id);
    current = current.parent_id ? byId.get(current.parent_id) : undefined;
  }
  return path.reverse().join("／");
}
