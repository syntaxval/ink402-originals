import { useEffect, useState } from "react";

/** Where the sheet is folded, as shares of its height. The sheet is drawn in `content/recipe.ts`. */
const FOLDS = [470 / 1400, 990 / 1400] as const;

/** A recipe on paper, folded like a letter. It opens by itself, and again on a click. */
export function RecipePaper({
  sheet,
  title,
  text,
}: {
  sheet: string;
  title: string;
  text: string;
}) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => setOpen(true), 550);
    return () => clearTimeout(timer);
  }, [ready]);

  const [first, second] = FOLDS;
  const part = (from: number, to: number) => ({
    top: `${from * 100}%`,
    height: `${(to - from) * 100}%`,
    backgroundImage: `url("${sheet}")`,
    backgroundSize: `100% ${100 / (to - from)}%`,
    backgroundPosition: `0 ${(from / (1 - (to - from))) * 100}%`,
  });

  return (
    <div className="flex w-full flex-col items-center gap-4">
      <img src={sheet} alt="" className="hidden" onLoad={() => setReady(true)} />
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={open ? `Fold ${title}` : `Unfold ${title}`}
        className="recipe-paper relative block w-full cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-offset-8 focus-visible:outline-amber-400"
        data-open={open}
      >
        {/* A little taller than its part, so no gap shows at the folds. */}
        <span className="recipe-part" style={part(first - 0.002, second + 0.002)} />
        <span className="recipe-part recipe-bottom" style={part(second, 1)}>
          <span className="recipe-back" />
        </span>
        <span className="recipe-part recipe-top" style={part(0, first)}>
          <span
            className="recipe-back"
            style={{ backgroundImage: 'url("/showcase/recipe-cover.webp")' }}
          />
        </span>
      </button>
      <details className="w-full max-w-lg text-xs text-slate-400">
        <summary className="cursor-pointer text-center hover:text-slate-200">Read as text</summary>
        <pre className="mt-3 whitespace-pre-wrap rounded-2xl border border-slate-800 bg-slate-950 p-5 font-mono leading-relaxed text-slate-200">
          {text}
        </pre>
      </details>
    </div>
  );
}
