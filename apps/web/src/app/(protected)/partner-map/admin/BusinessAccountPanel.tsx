"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, RefreshCw, Search, ShieldCheck, UserRound, X } from "lucide-react";
import { toast } from "sonner";
import { ApiError, partnerMapApi, usersApi } from "@/lib/api";
import type { UserSummary } from "@/lib/api/core";
import type { PartnerBusinessAccount } from "@/lib/partner-map-types";

export default function BusinessAccountPanel({ businessId }: { businessId: string }) {
  const [accounts, setAccounts] = useState<PartnerBusinessAccount[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<UserSummary[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await partnerMapApi.adminBusinessAccounts(businessId);
      setAccounts(next);
      setSelectedIds(next.filter((account) => account.is_active).map((account) => account.user_id));
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "載入店家帳號失敗");
    } finally {
      setLoading(false);
    }
  }, [businessId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!open || search.trim().length < 2) {
      setOptions([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const next = await usersApi.listForSearch(search.trim());
        if (!cancelled) setOptions(next);
      } catch (error) {
        if (!cancelled) toast.error(error instanceof ApiError ? error.message : "搜尋使用者失敗");
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, search]);

  const addUser = (user: UserSummary) => {
    setSelectedIds((current) => current.includes(user.id) ? current : [...current, user.id]);
    setAccounts((current) => current.some((account) => account.user_id === user.id)
      ? current
      : [...current, {
        id: `new-${user.id}`,
        business_id: businessId,
        user_id: user.id,
        display_name: user.display_name,
        email: user.email,
        is_active: true,
        created_at: "",
        updated_at: "",
      }]);
    setSearch("");
    setOpen(false);
  };

  const removeUser = (userId: string) => {
    setSelectedIds((current) => current.filter((id) => id !== userId));
  };

  const save = async () => {
    setSaving(true);
    try {
      const next = await partnerMapApi.replaceBusinessAccounts(businessId, selectedIds);
      setAccounts(next);
      setSelectedIds(next.filter((account) => account.is_active).map((account) => account.user_id));
      toast.success("已更新店家帳號權限");
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "更新店家帳號失敗");
    } finally {
      setSaving(false);
    }
  };

  const activeAccounts = accounts.filter((account) => selectedIds.includes(account.user_id));

  return (
    <section className="card min-w-0 p-4 sm:p-5">
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <ShieldCheck className="shrink-0 text-[var(--primary-text)]" size={16} aria-hidden="true" />店家帳號權限
          </h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            指定帳號可由「我的店家」更新公開資料與營業時間。
          </p>
        </div>
        <button type="button" className="topbar-icon-btn h-11 w-11 shrink-0 self-end sm:self-auto" onClick={() => void load()} aria-label="重新整理店家帳號">
          <RefreshCw size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="relative mt-4 min-w-0">
        <label className="flex min-h-11 min-w-0 items-center gap-2 rounded-md border border-[var(--border)] px-3 focus-within:border-[var(--border-focus)] focus-within:ring-2 focus-within:ring-[var(--border-focus)]">
          <span className="sr-only">搜尋可管理的店家帳號</span>
          <Search className="shrink-0 text-[var(--text-muted)]" size={15} aria-hidden="true" />
          <input
            className="min-h-11 min-w-0 flex-1 bg-transparent text-sm outline-none"
            placeholder="搜尋姓名或電子郵件地址以新增帳號"
            value={search}
            onFocus={() => setOpen(true)}
            onChange={(event) => { setSearch(event.target.value); setOpen(true); }}
          />
        </label>
        {open && options.length > 0 && (
          <div className="absolute left-0 right-0 top-[calc(100%+0.35rem)] z-20 max-h-56 overflow-y-auto rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1">
            {options.map((user) => (
              <button key={user.id} type="button" className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded px-2 py-2 text-left hover:bg-[var(--bg-elevated)]" onClick={() => addUser(user)}>
                <UserRound className="shrink-0 text-[var(--primary-text)]" size={15} aria-hidden="true" />
                <span className="min-w-0 flex-1"><span className="block break-words text-sm text-[var(--text-primary)]">{user.display_name}</span><span className="block break-all text-xs text-[var(--text-muted)]">{user.email}</span></span>
                {selectedIds.includes(user.id) && <Check className="shrink-0 text-[var(--primary-text)]" size={15} aria-hidden="true" />}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="mt-3 space-y-2" aria-live="polite">
        {loading ? <p className="text-xs text-[var(--text-muted)]">載入帳號中…</p> : activeAccounts.length === 0 ? (
          <p className="rounded-md border border-dashed border-[var(--border)] p-3 text-xs text-[var(--text-muted)]">尚未指定店家帳號。</p>
        ) : activeAccounts.map((account) => (
          <div key={account.user_id} className="flex min-w-0 flex-col gap-2 rounded-md border border-[var(--border)] px-3 py-2 sm:flex-row sm:items-center">
            <UserRound className="shrink-0 text-[var(--primary-text)]" size={15} aria-hidden="true" />
            <span className="min-w-0 flex-1"><span className="block break-words text-sm text-[var(--text-primary)]">{account.display_name}</span><span className="block break-all text-xs text-[var(--text-muted)]">{account.email}</span></span>
            <button type="button" className="topbar-icon-btn h-11 w-11 shrink-0 self-end sm:self-auto" onClick={() => removeUser(account.user_id)} aria-label={`移除 ${account.display_name}`}><X size={14} /></button>
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-col sm:flex-row sm:justify-end">
        <button type="button" className="btn btn-primary min-h-11 w-full sm:w-auto" disabled={saving || loading} onClick={() => void save()}>{saving ? "儲存中…" : "儲存帳號權限"}</button>
      </div>
    </section>
  );
}
