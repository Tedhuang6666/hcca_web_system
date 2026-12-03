import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/** 目前開啟中的對話框（由下而上），只有最上層回應 Esc 與 Tab。 */
const openDialogStack: HTMLElement[] = [];

function focusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
    .filter((element) => element.getClientRects().length > 0 || element === document.activeElement);
}

interface UseDialogFocusOptions {
  active: boolean;
  dialogRef: RefObject<HTMLElement | null>;
  portalRef: RefObject<HTMLElement | null>;
  initialFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}

export function useDialogFocus({
  active,
  dialogRef,
  portalRef,
  initialFocusRef,
  onClose,
}: UseDialogFocusOptions): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!active) return;
    const dialog = dialogRef.current;
    const portal = portalRef.current;
    if (!dialog || !portal) return;

    const previousFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const previousOverflow = document.body.style.overflow;
    const inertSiblings = new Map<HTMLElement, { inert: boolean; ariaHidden: string | null }>();
    document.body.style.overflow = "hidden";
    for (const child of Array.from(document.body.children)) {
      if (child === portal) continue;
      const element = child as HTMLElement;
      inertSiblings.set(element, {
        inert: element.hasAttribute("inert"),
        ariaHidden: element.getAttribute("aria-hidden"),
      });
      element.setAttribute("inert", "");
      element.setAttribute("aria-hidden", "true");
    }
    openDialogStack.push(dialog);

    const focusTarget = dialog.querySelector<HTMLElement>("[data-autofocus]")
      ?? initialFocusRef.current
      ?? focusableElements(dialog)[0]
      ?? dialog;
    const focusFrame = requestAnimationFrame(() => focusTarget.focus());

    const handleKeyDown = (event: KeyboardEvent) => {
      if (openDialogStack[openDialogStack.length - 1] !== dialog) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const focusable = focusableElements(dialog);
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!dialog.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleKeyDown);
      const index = openDialogStack.lastIndexOf(dialog);
      if (index >= 0) openDialogStack.splice(index, 1);
      document.body.style.overflow = previousOverflow;
      for (const [element, previous] of inertSiblings) {
        if (previous.inert) element.setAttribute("inert", "");
        else element.removeAttribute("inert");
        if (previous.ariaHidden === null) element.removeAttribute("aria-hidden");
        else element.setAttribute("aria-hidden", previous.ariaHidden);
      }
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [active, dialogRef, initialFocusRef, portalRef]);
}
