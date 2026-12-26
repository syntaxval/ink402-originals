import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";

export type ToastVariant = "error" | "success" | "info";

export interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
  /** Auto-dismiss timeout in ms; `null` keeps the toast persistent until dismissed. */
  durationMs: number | null;
}

export interface ToastViewportProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

type AriaNotifyDocument = Document & {
  ariaNotify?: (announcement: string, options?: { priority?: "high" | "normal" }) => void;
};

function ToastCard({
  toast,
  onDismiss,
  buttonRef,
}: {
  toast: ToastItem;
  onDismiss: (id: string, wasFocused: boolean) => void;
  buttonRef: (el: HTMLButtonElement | null) => void;
}) {
  const cardRef = useRef<HTMLElement | null>(null);
  const pausedRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const remainingRef = useRef<number | null>(toast.durationMs);
  const startedAtRef = useRef<number>(Date.now());

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startTimer = useCallback(() => {
    if (remainingRef.current === null || pausedRef.current) return;
    clearTimer();
    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(() => {
      onDismiss(toast.id, false);
    }, remainingRef.current);
  }, [clearTimer, onDismiss, toast.id]);

  useEffect(() => {
    startTimer();
    return clearTimer;
  }, [startTimer, clearTimer]);

  // Pause auto-dismiss while pointer hovers or focus is inside the toast
  useEffect(() => {
    const el = cardRef.current;
    if (!el || toast.durationMs === null) return;

    const pause = () => {
      if (remainingRef.current === null || pausedRef.current) return;
      pausedRef.current = true;
      const elapsed = Date.now() - startedAtRef.current;
      remainingRef.current = Math.max(0, remainingRef.current - elapsed);
      clearTimer();
    };
    const resume = () => {
      if (remainingRef.current === null || !pausedRef.current) return;
      pausedRef.current = false;
      startTimer();
    };
    const handleFocusOut = (e: FocusEvent) => {
      if (!el.contains(e.relatedTarget as Node | null)) {
        resume();
      }
    };

    el.addEventListener("mouseenter", pause);
    el.addEventListener("mouseleave", resume);
    el.addEventListener("focusin", pause);
    el.addEventListener("focusout", handleFocusOut);
    return () => {
      el.removeEventListener("mouseenter", pause);
      el.removeEventListener("mouseleave", resume);
      el.removeEventListener("focusin", pause);
      el.removeEventListener("focusout", handleFocusOut);
    };
  }, [clearTimer, startTimer, toast.durationMs]);

  const styles =
    toast.variant === "error"
      ? {
          card: "border-rose-500/45 bg-slate-900/95 text-rose-100 shadow-rose-950/40",
          iconWrap: "bg-rose-500/15 text-rose-400",
          Icon: AlertCircle,
        }
      : toast.variant === "success"
        ? {
            card: "border-emerald-500/45 bg-slate-900/95 text-emerald-100 shadow-emerald-950/40",
            iconWrap: "bg-emerald-500/15 text-emerald-400",
            Icon: CheckCircle2,
          }
        : {
            card: "border-amber-400/40 bg-slate-900/95 text-amber-100 shadow-amber-950/40",
            iconWrap: "bg-amber-400/15 text-amber-300",
            Icon: Info,
          };

  const { Icon } = styles;

  return (
    <article
      ref={cardRef}
      className={`toast-card pointer-events-auto flex w-full items-start gap-3 rounded-2xl border px-3.5 py-3 shadow-2xl backdrop-blur-xl ${styles.card}`}
    >
      <div
        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${styles.iconWrap}`}
        aria-hidden="true"
      >
        <Icon className="h-4 w-4" />
      </div>

      <p className="min-w-0 flex-1 break-words pt-0.5 text-xs leading-relaxed sm:text-[13px]">
        {toast.message}
      </p>

      <button
        ref={buttonRef}
        type="button"
        aria-label="Dismiss notification"
        onClick={(e) => onDismiss(toast.id, document.activeElement === e.currentTarget)}
        className="shrink-0 cursor-pointer rounded-lg p-1 text-slate-400 transition hover:bg-slate-800/90 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
      >
        <X className="h-4 w-4" />
      </button>
    </article>
  );
}

/**
 * Responsive top-layer toast notification region.
 * - Uses native `popover="manual"` when available so notifications stay above sticky headers
 *   and drawers without light-dismissing on outside clicks; falls back to fixed positioning.
 * - Announces new messages via `document.ariaNotify()` with an ARIA live-region fallback.
 * - Anchors bottom-right on desktop and full-width bottom (safe-area aware) on mobile.
 */
export function ToastViewport({ toasts, onDismiss }: ToastViewportProps) {
  const viewportRef = useRef<HTMLElement | null>(null);
  const liveRegionRef = useRef<HTMLDivElement | null>(null);
  const announcedIdsRef = useRef<Set<string>>(new Set());
  const closeButtonsRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const priorFocusRef = useRef<HTMLElement | null>(null);

  // Promote/demote the manual popover in the Top Layer when toasts appear/clear
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof el.showPopover !== "function") return;

    if (toasts.length > 0) {
      if (!el.matches(":popover-open")) {
        try {
          el.showPopover();
        } catch {
          // Ignore if already open or detached
        }
      }
    } else if (el.matches(":popover-open")) {
      try {
        el.hidePopover();
      } catch {
        // Ignore if already closed
      }
    }
  }, [toasts.length]);

  // Announce newly added toast text (visible message only) via ariaNotify() or fallback live region
  useEffect(() => {
    const doc = document as AriaNotifyDocument;
    for (const toast of toasts) {
      if (announcedIdsRef.current.has(toast.id)) continue;
      announcedIdsRef.current.add(toast.id);

      if (typeof doc.ariaNotify === "function") {
        doc.ariaNotify(toast.message, {
          priority: toast.variant === "error" ? "high" : "normal",
        });
      } else if (liveRegionRef.current) {
        liveRegionRef.current.textContent = toast.message;
      }
    }

    if (toasts.length === 0 && liveRegionRef.current) {
      liveRegionRef.current.textContent = "";
    }
  }, [toasts]);

  // Track last focused element outside the toast region so dismissing a focused toast restores focus
  useEffect(() => {
    function handleFocusIn(e: FocusEvent) {
      const target = e.target as HTMLElement | null;
      if (target && viewportRef.current && !viewportRef.current.contains(target)) {
        priorFocusRef.current = target;
      }
    }
    document.addEventListener("focusin", handleFocusIn);
    return () => document.removeEventListener("focusin", handleFocusIn);
  }, []);

  const handleDismiss = useCallback(
    (id: string, wasFocused: boolean) => {
      if (wasFocused) {
        const idx = toasts.findIndex((t) => t.id === id);
        const remaining = toasts.filter((t) => t.id !== id);
        const nextToast = remaining[idx] ?? remaining[idx - 1];
        if (nextToast) {
          closeButtonsRef.current.get(nextToast.id)?.focus();
        } else {
          priorFocusRef.current?.focus();
        }
      }
      onDismiss(id);
    },
    [onDismiss, toasts],
  );

  return (
    <>
      <p className="sr-only">Notifications</p>
      <div ref={liveRegionRef} className="sr-only" aria-live="assertive" aria-atomic="true" />

      <section
        ref={viewportRef}
        aria-label="Notifications"
        {...({ popover: "manual" } as Record<string, string>)}
        className={`toast-viewport pointer-events-none fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] top-auto z-50 m-0 flex max-w-none flex-col gap-2.5 overflow-visible border-0 bg-transparent p-0 sm:inset-x-auto sm:bottom-5 sm:right-5 sm:w-full sm:max-w-sm ${
          toasts.length === 0 ? "hidden" : ""
        }`}
      >
        {toasts.map((toast) => (
          <ToastCard
            key={toast.id}
            toast={toast}
            onDismiss={handleDismiss}
            buttonRef={(el) => {
              if (el) {
                closeButtonsRef.current.set(toast.id, el);
              } else {
                closeButtonsRef.current.delete(toast.id);
              }
            }}
          />
        ))}
      </section>
    </>
  );
}
