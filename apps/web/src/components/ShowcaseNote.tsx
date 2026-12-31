import { FlaskConical } from "lucide-react";
import { SOURCE_URL } from "../showcase/mode.js";

/** Says what is real in the public demo and what is not. */
export function ShowcaseNote() {
  return (
    <aside className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-2xl border border-slate-800/90 bg-slate-900/50 px-4 py-2.5 text-xs text-slate-400">
      <p>
        <FlaskConical className="mr-2 inline h-3.5 w-3.5 align-[-2px] text-amber-400" />
        <strong className="font-semibold text-slate-200">
          ink402 originals, live on Stellar testnet.
        </strong>{" "}
        Accounts, payments and signatures are real. The money is test money.
      </p>
      <a
        href="#about"
        className="font-medium text-amber-300 underline-offset-2 hover:underline sm:ml-auto"
      >
        What is this?
      </a>
      <a
        href={SOURCE_URL}
        target="_blank"
        rel="noreferrer"
        className="font-medium text-amber-300 underline-offset-2 hover:underline"
      >
        Source on GitHub
      </a>
    </aside>
  );
}
