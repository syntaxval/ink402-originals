import { useMutation } from "@tanstack/react-query";
import { Loader2, SearchCheck } from "lucide-react";
import { useEffect, useState } from "react";
import type { AutographVerifyResult } from "../lib/x402-client.js";
import { leakPicture, signPicture } from "./pictures.js";
import { REGULAR_COPIES, REGULARS } from "./regulars.js";
import { signVideo } from "./video.js";

const LEAKS = [
  {
    slug: "banana-cake",
    label: "Leak the recipe",
    picture: "/showcase/recipe-sheet.webp",
    change: "cropped, then saved as a JPEG at 60%",
  },
  {
    slug: "matterhorn",
    label: "Leak the photo",
    picture: "/showcase/photo.jpg",
    change: "cropped, then saved as a JPEG at 60%",
  },
  {
    slug: "ink402-promo",
    label: "Leak the film",
    picture: null,
    change: "renamed, but not compressed again",
  },
] as const;

interface Leak {
  file: File;
  url: string;
  leaker: string;
  change: string;
}

async function makeLeak({ slug, picture, change }: (typeof LEAKS)[number]): Promise<Leak> {
  const copies = REGULAR_COPIES.filter((copy) => copy.slug === slug);
  const copy = copies[Math.floor(Math.random() * copies.length)];
  if (!copy) throw new Error("There is nothing to leak");
  const leaked = picture
    ? await leakPicture(await signPicture(picture, copy.autographId))
    : await signVideo(copy.autographId);
  const file = new File([leaked], picture ? "leak.jpg" : "leak.mp4", { type: leaked.type });
  return { file, url: URL.createObjectURL(file), leaker: copy.name, change };
}

/** One of three buyers leaks their copy. The visitor guesses who, then the reader finds out. */
export function LeakGame({
  onTrace,
  isTracing,
  result,
}: {
  onTrace: (file: File | null) => void;
  isTracing: boolean;
  result: AutographVerifyResult | null;
}) {
  const [guess, setGuess] = useState<string | null>(null);
  const making = useMutation({
    mutationFn: makeLeak,
    onMutate: () => {
      setGuess(null);
      onTrace(null);
    },
  });
  const leak = making.data;
  useEffect(() => () => leak && URL.revokeObjectURL(leak.url), [leak]);
  const found = result?.matchedPurchase?.buyerName;

  return (
    <div className="mb-5 rounded-2xl border border-slate-800 bg-slate-950/60 p-4">
      <h4 className="text-sm font-semibold text-slate-100">Who leaked it?</h4>
      <p className="mt-1 text-xs leading-relaxed text-slate-400">
        Alice, Bob and Carol are made up, and each has a signed copy. Pick a file, and one of them
        secretly puts theirs online.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {LEAKS.map((option) => (
          <button
            key={option.slug}
            type="button"
            disabled={making.isPending || isTracing}
            onClick={() => making.mutate(option)}
            className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:border-sky-400/60 disabled:opacity-60"
          >
            {making.isPending && making.variables.slug === option.slug && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            )}
            {option.label}
          </button>
        ))}
      </div>
      {making.isError && <p className="mt-3 text-xs text-rose-300">{making.error.message}</p>}

      {leak && !making.isPending && (
        <div className="mt-4 flex flex-col gap-4 sm:flex-row">
          {leak.file.type.startsWith("video/") ? (
            <video
              src={leak.url}
              controls
              playsInline
              className="max-h-56 rounded-xl border border-slate-800 bg-black sm:max-w-72"
            >
              <track kind="captions" />
            </video>
          ) : (
            <img
              src={leak.url}
              alt="The leaked copy"
              className="max-h-56 self-start rounded-xl border border-slate-800 sm:max-w-72"
            />
          )}
          <div className="space-y-3 text-xs text-slate-300">
            <p>
              This turned up online. It was {leak.change}.{" "}
              <a
                href={leak.url}
                download={leak.file.name}
                className="text-sky-300 underline-offset-2 hover:underline"
              >
                Save it
              </a>{" "}
              if you want to change it some more.
            </p>
            <fieldset className="flex flex-wrap items-center gap-2">
              <legend className="mb-2 text-slate-400">Your guess?</legend>
              {REGULARS.map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={guess === name}
                  onClick={() => setGuess(name)}
                  className={`cursor-pointer rounded-full border px-3 py-1.5 font-medium transition ${
                    guess === name
                      ? "border-amber-400/60 bg-amber-400/15 text-amber-200"
                      : "border-slate-700 text-slate-300 hover:border-slate-500"
                  }`}
                >
                  {name}
                </button>
              ))}
            </fieldset>
            <button
              type="button"
              disabled={isTracing}
              onClick={() => onTrace(leak.file)}
              className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-sky-400 px-4 py-2 font-semibold text-slate-950 transition hover:bg-sky-300 disabled:opacity-60"
            >
              {isTracing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <SearchCheck className="h-3.5 w-3.5" />
              )}
              {isTracing ? "Reading the signature…" : "Find the leaker"}
            </button>
            {found && !isTracing && (
              <p className="text-sm text-slate-100" role="status">
                The file says <strong className="text-amber-300">{found}</strong>, and it was{" "}
                {leak.leaker}.
                {guess && (guess === leak.leaker ? " You guessed right." : ` You said ${guess}.`)}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
