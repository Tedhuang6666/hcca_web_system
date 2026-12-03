"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ApiError, petitionsApi, usersApi } from "@/lib/api";
import type { PetitionCreatedOut, PetitionTypeOut } from "@/lib/types";
import DraftStatus from "@/components/ui/DraftStatus";
import AnimatedFileUpload from "@/components/ui/AnimatedFileUpload";
import { useDraftAutosave } from "@/hooks/useDraftAutosave";

type PetitionDraft = {
  typeId: string;
  title: string;
  content: string;
};

export default function NewPetitionPage() {
  const [types, setTypes] = useState<PetitionTypeOut[]>([]);
  const [typeId, setTypeId] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<PetitionCreatedOut | null>(null);
  const [submitError, setSubmitError] = useState("");
  const [typesError, setTypesError] = useState("");
  const [accountName, setAccountName] = useState("");
  const [accountEmail, setAccountEmail] = useState("");
  const [authState, setAuthState] = useState<"checking" | "authenticated" | "unauthenticated">("checking");
  const [draftScope, setDraftScope] = useState("user");

  useEffect(() => {
    let cancelled = false;
    void usersApi.me()
      .then((user) => {
        if (cancelled) return;
        setAccountName(user.display_name);
        setAccountEmail(user.email);
        setDraftScope(`user:${user.id}`);
        setAuthState("authenticated");
      })
      .catch(() => {
        if (!cancelled) setAuthState("unauthenticated");
      });
    petitionsApi.listTypes()
      .then((items) => {
        setTypes(items);
        if (items[0]) setTypeId(items[0].id);
      })
      .catch(() => setTypesError("無法載入陳情類型，請重新整理頁面後再試。"));
    return () => { cancelled = true; };
  }, []);

  const restoreDraft = useCallback((draft: PetitionDraft) => {
    setTypeId(draft.typeId);
    setTitle(draft.title);
    setContent(draft.content);
    toast.info("已復原未送出的陳情草稿");
  }, []);

  const { clearDraft, flushDraft, lastSavedAt } = useDraftAutosave<PetitionDraft>({
    key: `petitions:new:${draftScope}`,
    value: { typeId, title, content },
    onRestore: restoreDraft,
    enabled: authState === "authenticated",
    isEmpty: useCallback((draft: PetitionDraft) => (
      !draft.title.trim() && !draft.content.trim()
    ), []),
  });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authState !== "authenticated" || submitting) return;
    setSubmitting(true);
    setSubmitError("");
    try {
      const result = await petitionsApi.submit({ type_id: typeId, title, content }, files);
      clearDraft();
      setCreated(result);
      toast.success("陳情案件已送出");
    } catch (err) {
      flushDraft();
      setSubmitting(false);
      if (err instanceof ApiError && err.status === 401) {
        window.location.assign("/login?next=%2Fpetitions%2Fnew");
        return;
      }
      setSubmitError(err instanceof ApiError ? err.message : "送件失敗，請稍後再試。");
      return;
    }
    setSubmitting(false);
  };

  if (created) {
    return (
      <div className="petition-receipt-page mx-auto max-w-2xl space-y-5 px-4">
        <article className="petition-receipt card space-y-4 p-4 sm:p-6">
          <div className="petition-receipt-seal" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.35" strokeLinecap="round" strokeLinejoin="round">
              <path d="m5 12 4.2 4.2L19 6.8" />
            </svg>
            <span>已收件</span>
          </div>
          <div className="petition-receipt-heading">
            <h1 className="text-xl font-semibold text-[var(--text-primary)]">案件已送出</h1>
          </div>
          <div className="petition-receipt-codes">
            <div className="petition-receipt-code col-span-full min-w-0 rounded-lg border border-[var(--border)] bg-[var(--bg-hover)] p-4">
              <p className="text-xs text-[var(--text-muted)]">案號</p>
              <p className="wrap-anywhere text-xl font-semibold tracking-wider text-[var(--text-primary)] sm:text-2xl sm:tracking-widest">{created.case_number}</p>
            </div>
          </div>
          <p className="break-words text-sm text-[var(--text-muted)]">{created.status_public_message}</p>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Link className="btn btn-primary min-h-11! w-full justify-center sm:w-auto" href={`/petitions/${created.id}`}>查看案件進度</Link>
            <Link className="btn btn-ghost min-h-11! w-full justify-center sm:w-auto" href="/petitions">回我的案件</Link>
          </div>
        </article>
      </div>
    );
  }

  if (authState === "checking") {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center" role="status">
        <p className="text-sm text-[var(--text-muted)]">正在確認登入狀態…</p>
      </div>
    );
  }

  if (authState === "unauthenticated") {
    return (
      <div className="mx-auto max-w-2xl space-y-5 px-4 py-10">
        <div>
          <h1 className="text-xl font-semibold text-[var(--text-primary)]">我要陳情</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            登入後以具名方式送出。
          </p>
        </div>
        <Link className="btn btn-primary min-h-11! w-full justify-center sm:w-auto" href="/login?next=%2Fpetitions%2Fnew">登入</Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4">
      <div>
        <h1 className="text-xl font-semibold text-[var(--text-primary)]">我要陳情</h1>
        <DraftStatus lastSavedAt={lastSavedAt} className="mt-2" />
      </div>
      <form onSubmit={submit} className="petition-submission-form card space-y-4 p-4 sm:p-5">
        <div className="break-words rounded-lg border border-[var(--border)] bg-[var(--bg-hover)] p-4 text-sm text-[var(--text-muted)]">
          系統會以目前登入帳號送件：{accountName || "未命名使用者"} · {accountEmail || "未提供電子郵件地址"}。
        </div>
        <label className="block">
          <span className="text-sm font-medium">陳情類型</span>
          <select className="input mt-1 min-h-11! w-full" value={typeId} onChange={(e) => setTypeId(e.target.value)} required>
            {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        {typesError && <p role="alert" className="break-words text-sm text-[var(--danger)]">{typesError}</p>}
        <label className="block">
          <span className="text-sm font-medium">標題</span>
          <input className="input mt-1 min-h-11! w-full" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} />
        </label>
        <label className="block">
          <span className="text-sm font-medium">陳情內容</span>
          <textarea className="input mt-1 min-h-52 w-full" placeholder="請描述事實、期待處理方式與相關時間地點" value={content} onChange={(e) => setContent(e.target.value)} required />
        </label>
        <AnimatedFileUpload
          accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
          multiple
          maxFiles={10}
          label="拖曳陳情附件到這裡"
          hint="可貼上圖片"
          onFiles={(selected) => setFiles((current) => [...current, ...selected].slice(0, 10))}
          onRemove={(removed) => setFiles((current) => current.filter((file) => file !== removed))}
        />
        {submitError && <p role="alert" className="break-words text-sm text-[var(--danger)]">{submitError}</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Link className="btn btn-ghost min-h-11! w-full justify-center sm:w-auto" href="/petitions">取消</Link>
          <button
            className="petition-submit-button btn btn-primary min-h-11! w-full justify-center sm:w-auto"
            disabled={submitting || !typeId}
            aria-busy={submitting}
          >
            {submitting ? "送出中..." : "送出陳情"}
          </button>
        </div>
      </form>
    </div>
  );
}
