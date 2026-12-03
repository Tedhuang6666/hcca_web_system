"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { recentActionPoint, shouldReduceMotion } from "@/lib/motion";
import { useDialogFocus } from "./useDialogFocus";
import styles from "./InteractionMotion.module.css";

type ModalSize = "sm" | "md" | "lg" | "xl" | "2xl" | "3xl" | "full";

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  size?: ModalSize;
  mobileFullscreen?: boolean;
  footer?: ReactNode;
}

const SIZE_CLASS: Record<ModalSize, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-xl",
  "2xl": "max-w-2xl",
  "3xl": "max-w-3xl",
  full: "max-w-full",
};

export default function Modal({
  title,
  onClose,
  children,
  size,
  mobileFullscreen = true,
  footer,
}: ModalProps) {
  const [mounted, setMounted] = useState(false);
  const [entered, setEntered] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useDialogFocus({
    active: mounted,
    dialogRef,
    portalRef: dialogRef,
    initialFocusRef: closeButtonRef,
    onClose,
  });

  useEffect(() => {
    setMounted(true);
  }, []);

  // 進場前量出觸發點：公文紙從使用者按下的位置展開，而不是憑空出現在畫面中央。
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!mounted || !surface || shouldReduceMotion()) return;
    const point = recentActionPoint();
    if (!point) return;
    const rect = surface.getBoundingClientRect();
    surface.style.setProperty("--sheet-origin", `${Math.round(point.x - rect.left)}px ${Math.round(point.y - rect.top)}px`);
    surface.dataset.origin = "trigger";
  }, [mounted]);

  useEffect(() => {
    if (!mounted) return;
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, [mounted]);

  if (!mounted) return null;

  const widthClass = SIZE_CLASS[size ?? "lg"];

  const mobileClass = mobileFullscreen
    ? "h-full max-h-full sm:my-auto sm:h-auto sm:max-h-[calc(100dvh-2rem)]"
    : "my-auto max-h-[calc(100dvh-2rem)]";
  const mobileRadius = mobileFullscreen ? "rounded-none sm:rounded-2xl" : "rounded-2xl";

  return createPortal(
    <div
      ref={dialogRef}
      data-modal-root="true"
      data-entered={entered ? "true" : "false"}
      className={`${styles.modalRoot} modal-root fixed inset-0 z-50 flex justify-center overflow-y-auto sm:items-center ${mobileFullscreen ? "items-stretch p-0 sm:p-4" : "items-start p-4"}`}
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={surfaceRef}
        className={`${styles.modalSurface} modal-surface ${mobileFullscreen ? "modal-surface-mobile" : ""} flex w-full ${widthClass} flex-col shadow-2xl ${mobileClass} ${mobileRadius}`}
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div
          className={`${styles.modalHeader} modal-header flex flex-shrink-0 items-center justify-between gap-3 p-5 pb-3`}
          style={{ borderBottom: "1px solid var(--border)" }}
        >
          <h2 id={titleId} className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>
            {title}
          </h2>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            className="modal-close-button flex h-11 w-11 items-center justify-center rounded-lg transition-colors"
            style={{ color: "var(--text-muted)" }}
            aria-label="關閉"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
        <div className={`${styles.modalContent} modal-content min-h-0 flex-1 overflow-y-auto p-5 pt-4`}>{children}</div>
        {footer && (
          <div
            className={`${styles.modalFooter} modal-footer flex flex-shrink-0 items-center justify-end gap-2 px-5 py-3 flex-wrap`}
            style={{ borderTop: "1px solid var(--border)", background: "var(--bg-elevated)" }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
