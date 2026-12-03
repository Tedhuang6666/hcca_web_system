"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Edit3, Save, Tags, X } from "lucide-react";
import { toast } from "sonner";
import { recommendedVendorsApi, ApiError } from "@/lib/api";
import { LoadingState } from "@/components/ui/LoadingState";
import type { RecommendedVendorCategoryOut } from "@/lib/types";

type CategoryForm = { name: string; description: string; sort_order: string; is_active: boolean };
const emptyForm: CategoryForm = { name: "", description: "", sort_order: "0", is_active: true };

export default function RecommendedVendorCategoriesPage() {
  const [categories, setCategories] = useState<RecommendedVendorCategoryOut[]>([]);
  const [form, setForm] = useState<CategoryForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setCategories(await recommendedVendorsApi.listCategoriesAdmin()); }
    catch (error) { toast.error(error instanceof ApiError ? error.message : "載入分類失敗"); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!form.name.trim()) { toast.error("分類名稱為必填"); return; }
    setSaving(true);
    try {
      const payload = { name: form.name.trim(), description: form.description.trim() || null, sort_order: Number(form.sort_order) || 0, is_active: form.is_active };
      if (editingId) await recommendedVendorsApi.updateCategory(editingId, payload);
      else await recommendedVendorsApi.createCategory(payload);
      setForm(emptyForm); setEditingId(null); await load(); toast.success(editingId ? "已更新分類" : "已建立分類");
    } catch (error) { toast.error(error instanceof ApiError ? error.message : "儲存分類失敗"); }
    finally { setSaving(false); }
  };

  const edit = (category: RecommendedVendorCategoryOut) => {
    setEditingId(category.id);
    setForm({ name: category.name, description: category.description || "", sort_order: String(category.sort_order), is_active: category.is_active });
  };

  return (
    <div className="mx-auto min-w-0 max-w-5xl space-y-5">
      <header className="space-y-1">
        <p className="flex items-center gap-2 text-sm font-medium text-[var(--primary-text)]"><Tags size={16} aria-hidden="true" />統一管理選項</p>
        <h1 className="text-xl font-semibold text-[var(--text-primary)]">商家分類</h1>
      </header>
      <section className="card min-w-0 p-4 sm:p-5">
        <div className="mb-4 flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center"><h2 className="font-semibold text-[var(--text-primary)]">{editingId ? "編輯分類" : "新增分類"}</h2>{editingId && <button type="button" className="btn btn-secondary min-h-11 w-full justify-center sm:w-auto" onClick={() => { setEditingId(null); setForm(emptyForm); }}><X size={15} aria-hidden="true" />取消編輯</button>}</div>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_7.5rem_auto]">
          <label className="grid min-w-0 gap-1 text-sm"><span className="text-[var(--text-secondary)]">分類名稱 <Required /></span><input className="input min-h-11 w-full" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="例如：便當、飲料" required /></label>
          <label className="grid min-w-0 gap-1 text-sm"><span className="text-[var(--text-secondary)]">說明 <Optional /></span><input className="input min-h-11 w-full" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
          <label className="grid min-w-0 gap-1 text-sm"><span className="text-[var(--text-secondary)]">排序 <Optional /></span><input className="input min-h-11 w-full" type="number" value={form.sort_order} onChange={(event) => setForm({ ...form, sort_order: event.target.value })} /></label>
          <label className="flex min-h-11 items-center gap-2 text-sm md:pt-6"><input type="checkbox" checked={form.is_active} onChange={(event) => setForm({ ...form, is_active: event.target.checked })} />啟用</label>
        </div>
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" className="btn btn-primary min-h-11 w-full justify-center sm:w-auto" disabled={saving} onClick={() => void save()}><Save size={15} aria-hidden="true" />{saving ? "儲存中…" : editingId ? "儲存分類" : "建立分類"}</button></div>
      </section>
      <section className="min-w-0 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-surface)]">
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] p-4"><Check size={16} className="text-[var(--success)]" aria-hidden="true" /><h2 className="font-semibold text-[var(--text-primary)]">分類清單</h2></div>
        {loading ? (
          <div className="flex justify-center p-4 sm:p-5">
            <LoadingState title="正在載入商家分類" compact plain />
          </div>
        ) : categories.length === 0 ? <p className="p-8 text-center text-sm text-[var(--text-muted)]">尚未建立分類。</p> : <div className="divide-y divide-[var(--border)]">{categories.map((category) => <div key={category.id} className="flex min-w-0 flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0 flex-1"><p className="wrap-break-word font-medium text-[var(--text-primary)]">{category.name} {!category.is_active && <span className="text-xs text-[var(--text-muted)]">（停用）</span>}</p>{category.description && <p className="mt-1 wrap-break-word text-sm text-[var(--text-muted)]">{category.description}</p>}</div><button type="button" className="btn btn-secondary min-h-11 w-full justify-center sm:w-auto" onClick={() => edit(category)}><Edit3 size={15} aria-hidden="true" />編輯</button></div>)}</div>}
      </section>
    </div>
  );
}

function Required() { return <em className="not-italic text-[var(--danger)]">必填</em>; }
function Optional() { return <span className="font-normal text-[var(--text-muted)]">選填</span>; }
