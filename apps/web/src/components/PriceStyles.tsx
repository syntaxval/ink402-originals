import {
  type CatalogItemPreview,
  calculateCurrentPriceUsdc,
  type PricingRule,
} from "@ink402/shared";
import { Heart, TrendingDown } from "lucide-react";
import { useState } from "react";
import { formatUsd } from "../lib/format.js";

type PriceDrop = Extract<PricingRule, { type: "dutch" }>;

const countdown = (seconds: number) =>
  seconds >= 3600
    ? `${Math.ceil(seconds / 60)}m`
    : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** The price now, when it changes next, and how far it can still fall. */
export function PriceDropPanel({ rule, nowMs }: { rule: PriceDrop; nowMs: number }) {
  const price = Number(calculateCurrentPriceUsdc(rule, new Date(nowMs)));
  const [start, floor] = [Number(rule.startPriceUsdc), Number(rule.floorPriceUsdc)];
  const isLowest = price <= floor;
  const elapsed = Math.max(0, Math.floor((nowMs - Date.parse(rule.startedAtIso)) / 1000));
  const step = isLowest ? rule.repeatsEverySeconds : (rule.intervalSeconds ?? 3600);
  const next = step && countdown(step - (elapsed % step));

  return (
    <div className="mt-4 space-y-3 rounded-2xl border border-amber-400/25 bg-amber-400/5 p-3.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="inline-flex items-center gap-1.5 font-semibold text-amber-300">
          <TrendingDown className="h-3.5 w-3.5" />
          Price drop
        </span>
        <span className="font-mono font-medium text-amber-200 tabular-nums">
          {isLowest ? (next ? `Starts over in ${next}` : "Lowest price") : `Drops in ${next}`}
        </span>
      </div>
      <div className="flex items-baseline justify-between">
        <div>
          <div className="text-[10px] uppercase tracking-wider text-slate-500">Price now</div>
          <div className="font-mono text-base font-semibold tabular-nums text-slate-100">
            {formatUsd(price)}
          </div>
        </div>
        <div className="text-right text-[11px] text-slate-400">
          <div>Started at {formatUsd(start)}</div>
          <div>Lowest {formatUsd(floor)}</div>
        </div>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-slate-800" aria-hidden="true">
        <div
          className="h-full rounded-full bg-amber-400 transition-[width] duration-700"
          style={{ width: `${start > floor ? ((price - floor) / (start - floor)) * 100 : 0}%` }}
        />
      </div>
    </div>
  );
}

/** Buttons for the whole amount. What is above the minimum is sent as a tip. */
export function PayWhatYouWant({
  item,
  tip,
  onTipChange,
}: {
  item: CatalogItemPreview;
  tip: number;
  onTipChange: (tip: string) => void;
}) {
  const [typed, setTyped] = useState("");
  if (item.pricing.type !== "pwyw") return null;
  const least = Number(item.pricing.minPriceUsdc);
  const suggested = Number(item.pricing.suggestedPriceUsdc);
  const amounts = [...new Set([least, suggested, 1, 5])].filter((amount) => amount >= least);
  const choose = (amount: number) =>
    onTipChange(amount > least ? String(Number((amount - least).toFixed(4))) : "0");
  const total = least + tip;

  return (
    <div className="space-y-2 rounded-2xl border border-slate-800/90 bg-slate-950/70 p-3">
      <div className="flex items-center justify-between text-[11px]">
        <span className="inline-flex items-center gap-1 font-medium text-rose-300">
          <Heart className="h-3 w-3" />
          Pay what you want
        </span>
        <span className="text-slate-400">From {formatUsd(least)}</span>
      </div>
      <div className="flex items-center gap-1.5">
        {amounts.map((amount) => {
          const isChosen = !typed && Math.abs(total - amount) < 0.00005;
          return (
            <button
              key={amount}
              type="button"
              aria-pressed={isChosen}
              onClick={() => {
                setTyped("");
                choose(amount);
              }}
              className={`cursor-pointer rounded-lg px-2 py-1 font-mono text-[11px] font-medium transition ${
                isChosen
                  ? "bg-rose-500/20 text-rose-200 ring-1 ring-rose-400/40"
                  : "bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              }`}
            >
              {formatUsd(amount)}
            </button>
          );
        })}
        <input
          type="text"
          inputMode="decimal"
          aria-label={`Your price in USD for ${item.title}`}
          placeholder="Other"
          value={typed}
          onChange={(event) => {
            const value = event.target.value.replace(/[^0-9.]/g, "");
            setTyped(value);
            choose(value ? Number(value) || 0 : suggested);
          }}
          className="w-16 min-w-0 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-200 placeholder:text-slate-500"
        />
      </div>
    </div>
  );
}
