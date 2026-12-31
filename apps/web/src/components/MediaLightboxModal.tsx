import type { CatalogItemPreview } from "@ink402/shared";
import { Download, X } from "lucide-react";
import { useEffect } from "react";
import { downloadUnlockedItem, isOnPaper } from "../lib/format.js";
import type { UnlockResult } from "../lib/x402-client.js";
import { KindIcon } from "./KindIcon.js";
import { RecipePaper } from "./RecipePaper.js";

export interface MediaLightboxModalProps {
  item: CatalogItemPreview;
  unlocked: UnlockResult;
  onClose: () => void;
}

export function MediaLightboxModal({ item, unlocked, onClose }: MediaLightboxModalProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const mediaSrc = unlocked.mediaUrl ?? unlocked.content;
  const photoSrc =
    unlocked.mediaUrl ??
    (unlocked.content.startsWith("data:")
      ? unlocked.content
      : `data:image/svg+xml;utf8,${encodeURIComponent(unlocked.content)}`);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
      className="scheme-dark fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
    >
      <button
        type="button"
        aria-label="Close viewer"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-slate-950/88 backdrop-blur-md"
      />
      <div className="relative z-10 flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-slate-700/70 bg-slate-900/95 shadow-2xl shadow-black/70 transition duration-200">
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-800/80 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-slate-950/70 px-2.5 py-1 text-[11px] font-medium capitalize text-slate-200">
              <KindIcon kind={item.kind} />
              {item.kind}
            </span>
            <h2 className="truncate text-sm font-semibold text-slate-50 sm:text-base">
              {item.title}
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => downloadUnlockedItem(item, unlocked)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:border-slate-600 hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              Download
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close viewer"
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-800/70 text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Cinema Stage */}
        <div className="flex flex-1 items-center justify-center overflow-auto bg-black/60 p-3 sm:p-5">
          {item.kind === "video" ? (
            <video
              src={mediaSrc}
              controls
              autoPlay
              playsInline
              className="max-h-[76vh] w-full rounded-2xl bg-black object-contain shadow-2xl"
            >
              <track kind="captions" />
            </video>
          ) : isOnPaper(item, unlocked) ? (
            <RecipePaper
              sheet={mediaSrc}
              {...(item.previewPayload.paper as { cover: string; back: string } | undefined)}
              title={item.title}
              text={unlocked.content}
            />
          ) : item.kind === "photo" ? (
            <img
              src={photoSrc}
              alt={item.title}
              className="max-h-[78vh] max-w-full rounded-2xl object-contain shadow-2xl"
            />
          ) : item.kind === "audio" ? (
            <div className="flex w-full max-w-2xl flex-col items-center justify-center gap-6 rounded-2xl border border-rose-500/20 bg-gradient-to-br from-rose-950/50 via-slate-950 to-amber-950/30 px-8 py-12 shadow-xl">
              <div className="flex h-14 items-end gap-1.5">
                {[40, 80, 55, 100, 70, 95, 50, 85, 60, 90, 45, 75].map((h) => (
                  <span
                    key={h}
                    style={{ height: `${h}%` }}
                    className="w-1.5 rounded-full bg-gradient-to-t from-rose-500/70 to-amber-300/90"
                  />
                ))}
              </div>
              <audio src={mediaSrc} controls autoPlay className="w-full">
                <track kind="captions" />
              </audio>
            </div>
          ) : (
            <pre className="max-h-[74vh] w-full overflow-auto rounded-2xl border border-slate-800 bg-slate-950 p-6 font-mono text-xs leading-relaxed text-slate-200 whitespace-pre-wrap sm:text-[13px]">
              {unlocked.content}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
