"use client";

import Link from "next/link";

export default function PetitionSharePage() {
  return (
    <div className="mx-auto max-w-2xl card space-y-3 p-4 sm:p-5">
      <p className="break-words text-[var(--text-muted)]">舊版分享連結已停用，以避免驗證碼出現在 URL 與存取紀錄中。</p>
      <Link className="btn btn-primary min-h-11! w-full justify-center sm:w-auto" href="/petitions">回案件查詢</Link>
    </div>
  );
}
