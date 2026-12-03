"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import BrandEmblem from "@/components/brand/BrandEmblem";
import { notificationsApi, apiErrorMessage } from "@/lib/api";

type Status = "idle" | "loading" | "done" | "error";

function UnsubscribeInner() {
  const token = useSearchParams().get("token") ?? "";
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState("");

  const handleUnsubscribe = async () => {
    setStatus("loading");
    try {
      const res = await notificationsApi.unsubscribe(token);
      setMessage(res.message);
      setStatus("done");
    } catch (e) {
      setMessage(apiErrorMessage(e, "退訂失敗，連結可能已失效"));
      setStatus("error");
    }
  };

  return (
    <main
      className="flex min-h-dvh items-center justify-center bg-[var(--bg-base)] px-4 py-8 sm:px-6"
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border bg-[var(--bg-surface)] shadow-lg border-border!"
      >
        <div className="flex items-center gap-3 bg-[#1a1a2e] px-5 py-5 sm:px-6">
          <BrandEmblem size={40} />
          <div>
            <p className="text-sm font-semibold text-white">新竹高中班聯會數位整合系統</p>
            <p className="text-xs font-medium tracking-widest text-[#c9a84c]">
              新竹高中班聯會
            </p>
          </div>
        </div>

        <div className="px-5 py-6 sm:px-6 sm:py-7">
          <h1 className="text-lg font-semibold text-fg-primary!">
            退訂電子郵件通知
          </h1>

          {!token ? (
            <p role="alert" className="mt-3 text-sm leading-6 text-fg-muted!">
              退訂連結無效或缺少參數，請從電子郵件中重新點擊連結。
            </p>
          ) : status === "done" ? (
            <p role="status" className="mt-3 text-sm leading-6 text-success!">
              {message}
            </p>
          ) : status === "error" ? (
            <p role="alert" className="mt-3 text-sm leading-6 text-danger!">
              {message}
            </p>
          ) : (
            <>
              <p className="mt-3 text-sm leading-6 text-fg-muted!">
                確認後將關閉此類通知的電子郵件寄送。您仍可在登入後的「通知設定」中隨時重新開啟，
                站內通知不受影響。
              </p>
              <button
                type="button"
                className="btn btn-primary mt-5 min-h-11 w-full"
                disabled={status === "loading"}
                onClick={handleUnsubscribe}
              >
                {status === "loading" ? "處理中…" : "確認退訂"}
              </button>
            </>
          )}

          <nav aria-label="退訂後導覽" className="mt-6 flex flex-col gap-2 sm:flex-row sm:gap-3">
            <Link href="/settings/notifications" className="btn btn-ghost min-h-11 flex-1 justify-center">
              通知設定
            </Link>
            <Link href="/" className="btn btn-ghost min-h-11 flex-1 justify-center">
              回首頁
            </Link>
          </nav>
        </div>
      </div>
    </main>
  );
}

export default function UnsubscribePage() {
  return (
    <Suspense fallback={null}>
      <UnsubscribeInner />
    </Suspense>
  );
}
