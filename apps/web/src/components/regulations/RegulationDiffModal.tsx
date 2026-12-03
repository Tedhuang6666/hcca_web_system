"use client";

import { useEffect, useMemo, useRef } from "react";

import type { RegulationRevisionOut } from "@/lib/types";
import { buildRegulationDiffRows, type RegulationDiffSegment } from "./regulationDiff";

function DiffSegment({ segment }: { segment: RegulationDiffSegment }) {
  const type = /^\s+$/u.test(segment.text) ? "equal" : segment.type;
  const toneClass = type === "add"
    ? "bg-[var(--success-dim)] text-[var(--success)]"
    : type === "remove"
      ? "bg-[var(--danger-dim)] text-[var(--danger)] line-through"
      : "text-[var(--text-secondary)]";
  return (
    <span className={toneClass}>
      {segment.text}
    </span>
  );
}

export default function RegulationDiffModal({
  revA,
  revB,
  onClose,
}: {
  revA: RegulationRevisionOut;
  revB: RegulationRevisionOut | null;
  onClose: () => void;
}) {
  const oldText = revA.content_snapshot ?? "";
  const newText = revB?.content_snapshot ?? "";
  const oldLabel = `v${revA.version} · ${new Date(revA.amended_at).toLocaleDateString("zh-TW")} · ${revA.change_brief}`;
  const newLabel = revB
    ? `v${revB.version} · ${new Date(revB.amended_at).toLocaleDateString("zh-TW")} · ${revB.change_brief}`
    : "目前版本（無快照）";

  const diffResult = useMemo(() => {
    return buildRegulationDiffRows(oldText, newText);
  }, [oldText, newText]);

  const addCount = diffResult.filter((row) => row.type === "add").length;
  const removeCount = diffResult.filter((row) => row.type === "remove").length;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (!dialog.open) dialog.showModal();
    closeButtonRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="fixed inset-0 z-50 m-0 flex h-dvh w-screen max-h-none max-w-none items-start justify-center overflow-y-auto border-0 bg-transparent p-4 backdrop:bg-[var(--bg-overlay)] sm:items-center"
      aria-labelledby="regulation-diff-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        className="relative flex min-h-0 w-full max-w-[68.75rem] flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-xl)] max-h-[90dvh]"
      >
        <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <span id="regulation-diff-title" className="text-sm font-semibold text-[var(--text-primary)]">
              版本比對
            </span>
            <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2">
              <span className="min-w-0 max-w-full break-words rounded-lg border border-[var(--danger-border)] bg-[var(--danger-dim)] px-2 py-1 text-xs text-[var(--danger)]">
                舊 {oldLabel}
              </span>
              <span className="shrink-0 text-xs text-[var(--text-muted)]">→</span>
              <span className="min-w-0 max-w-full break-words rounded-lg border border-[var(--success-border)] bg-[var(--success-dim)] px-2 py-1 text-xs text-[var(--success)]">
                新 {newLabel}
              </span>
            </div>
          </div>
          <button ref={closeButtonRef} type="button" onClick={onClose} className="topbar-icon-btn shrink-0" aria-label="關閉">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto font-mono text-xs leading-[1.65]">
          {diffResult.length === 0
            ? <p className="p-8 text-center text-sm text-[var(--text-muted)]">兩個版本內容完全相同</p>
            : diffResult.map((row, index) => {
                const isAdd = row.type === "add";
                const isRemove = row.type === "remove";
                return (
                  <div
                    key={index}
                    className={`flex items-start px-3 py-px ${row.segments ? "bg-transparent" : isAdd ? "bg-[var(--success-dim)]" : isRemove ? "bg-[var(--danger-dim)]" : "bg-transparent"}`}
                  >
                    <span
                      className={`w-5 flex-shrink-0 select-none text-center font-bold ${isAdd ? "text-[var(--success)]" : isRemove ? "text-[var(--danger)]" : "text-[var(--text-disabled)]"}`}
                    >
                      {isAdd ? "+" : isRemove ? "−" : " "}
                    </span>
                    <span
                      className={`min-w-0 flex-1 whitespace-pre-wrap break-all pl-1 ${isAdd ? "text-[var(--success)]" : isRemove ? "text-[var(--danger)]" : "text-[var(--text-secondary)]"} ${row.type === "equal" ? "opacity-80" : ""}`}
                    >
                      {row.segments?.length
                        ? row.segments.map((segment, segmentIndex) => (
                            <DiffSegment key={segmentIndex} segment={segment} />
                          ))
                        : row.text || " "}
                    </span>
                  </div>
                );
              })}
        </div>

        <div className="grid shrink-0 grid-cols-2 gap-x-4 gap-y-2 border-t border-[var(--border)] bg-[var(--bg-elevated)] px-4 py-3 text-xs sm:flex sm:items-center sm:gap-4 sm:px-5 sm:py-2">
          <span className="text-[var(--success)]">＋ {addCount} 行新增</span>
          <span className="text-[var(--danger)]">－ {removeCount} 行刪除</span>
          <span className="text-[var(--text-muted)]">
            {diffResult.filter((row) => row.type === "equal").length} 行不變
          </span>
        </div>
      </div>
    </dialog>
  );
}
