import { useEffect, useRef, useState } from "react";

export interface CatalogSkeletonGridProps {
  loading: boolean;
  count?: number;
}

const CARD_INDICES = [0, 1, 2] as const;

/**
 * Semantic skeleton grid matching CatalogCard's exact silhouette.
 * Keeps a persistent live region outside the busy container so screen readers
 * announce loading cleanly without reading placeholder elements.
 */
export function CatalogSkeletonGrid({ loading, count = 3 }: CatalogSkeletonGridProps) {
  const [statusMessage, setStatusMessage] = useState("");
  const lastMessageRef = useRef("");

  useEffect(() => {
    if (!loading) {
      setStatusMessage("");
      return;
    }
    const timer = window.setTimeout(() => {
      let msg = "Loading drops…";
      if (msg === lastMessageRef.current) {
        msg += "\u00A0";
      }
      lastMessageRef.current = msg;
      setStatusMessage(msg);
    }, 100);
    return () => window.clearTimeout(timer);
  }, [loading]);

  const cards = count === 3 ? CARD_INDICES : Array.from({ length: count }, (_, i) => i);

  return (
    <>
      <p className="sr-only" role="status">
        {statusMessage}
      </p>
      {loading && (
        <section
          className="skeleton grid gap-6 md:grid-cols-3"
          aria-busy="true"
          inert
          aria-hidden="true"
        >
          {cards.map((idx) => (
            <article
              key={idx}
              className="flex flex-col overflow-hidden rounded-3xl border border-slate-800/80 bg-slate-900/50 shadow-lg shadow-black/25"
            >
              <div className="skeleton-media aspect-[16/10] w-full" />
              <div className="flex flex-1 flex-col gap-3 p-5">
                <div className="space-y-2">
                  <h3 className="text-base font-semibold leading-snug">Loading drop title</h3>
                  <p className="text-xs leading-relaxed">
                    Loading drop description placeholder text for two lines
                  </p>
                </div>
                <div className="mt-auto flex items-center justify-between gap-3 pt-3 border-t border-slate-800/60">
                  <span className="skeleton-chip rounded-full px-3 py-1 text-[11px]">
                    Creator name
                  </span>
                  <button type="button" className="rounded-xl px-4 py-2 text-xs font-semibold">
                    Unlock drop
                  </button>
                </div>
              </div>
            </article>
          ))}
        </section>
      )}
    </>
  );
}
