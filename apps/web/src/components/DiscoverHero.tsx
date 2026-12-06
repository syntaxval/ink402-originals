import { Fingerprint, Heart, PenTool, Search, ShieldCheck, X } from "lucide-react";
import type { ActiveWalletSummary, CategoryFilter } from "../lib/format.js";

const CATEGORIES: ReadonlyArray<{ id: CategoryFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "owned", label: "My Library" },
  { id: "photo", label: "Photos" },
  { id: "video", label: "Videos" },
  { id: "audio", label: "Audio" },
  { id: "writing", label: "Recipes & Essays" },
  { id: "auction", label: "Auctions" },
  { id: "api", label: "Agent APIs" },
];

export interface DiscoverHeroProps {
  activeWalletSummary: ActiveWalletSummary | null;
  passkeySupported: boolean;
  isProvisioningWallet: boolean;
  categoryFilter: CategoryFilter;
  categoryCounts: Record<CategoryFilter, number>;
  searchQuery: string;
  onGetStarted: () => void;
  onOpenPublish: () => void;
  onCategoryChange: (cat: CategoryFilter) => void;
  onSearchChange: (q: string) => void;
}

export function DiscoverHero({
  activeWalletSummary,
  isProvisioningWallet,
  categoryFilter,
  categoryCounts,
  searchQuery,
  onGetStarted,
  onOpenPublish,
  onCategoryChange,
  onSearchChange,
}: DiscoverHeroProps) {
  return (
    <div className="space-y-5">
      {/* Compact Editorial Hero */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-800/80 bg-gradient-to-br from-slate-900/90 via-slate-950 to-slate-950 px-6 py-6 sm:px-8 sm:py-7">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-amber-400/10 blur-3xl"
        />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-2.5">
            <h2 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
              Unlock original work in one tap.
            </h2>
            <p className="text-sm leading-relaxed text-slate-400">
              No subscriptions, no logins, no waiting. Pay creators directly — every download is
              invisibly autographed to you.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900/80 px-3 py-1 text-slate-300">
                <Fingerprint className="h-3.5 w-3.5 text-amber-400" />
                1-tap Touch ID unlock
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900/80 px-3 py-1 text-slate-300">
                <Heart className="h-3.5 w-3.5 text-rose-400" />
                98% to creators · 0% fee on tips
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900/80 px-3 py-1 text-slate-300">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                Download &amp; keep forever
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {!activeWalletSummary ? (
              <button
                type="button"
                onClick={onGetStarted}
                disabled={isProvisioningWallet}
                className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-semibold text-slate-950 shadow-lg shadow-amber-400/10 transition hover:bg-amber-300 disabled:opacity-60"
              >
                <Fingerprint className="h-4 w-4" />
                {isProvisioningWallet ? "Setting up your safe…" : "Get Started Free ($500 Sandbox)"}
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenPublish}
                className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700/90 bg-slate-900/80 px-4 py-2.5 text-xs font-semibold text-slate-200 transition hover:border-amber-400/50 hover:text-amber-200"
              >
                <PenTool className="h-3.5 w-3.5 text-amber-400" />
                Publish your work
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Discovery Bar: Category Filter Pills + Live Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="tablist"
          aria-label="Filter by category"
          className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0"
        >
          {CATEGORIES.map((cat) => {
            const isActive = categoryFilter === cat.id;
            const count = categoryCounts[cat.id];
            const isLibrary = cat.id === "owned";
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onCategoryChange(cat.id)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                  isActive
                    ? isLibrary
                      ? "bg-emerald-400 text-slate-950 shadow-sm"
                      : "bg-slate-100 text-slate-950 shadow-sm"
                    : isLibrary && count > 0
                      ? "border border-emerald-500/35 bg-emerald-500/10 text-emerald-200 hover:border-emerald-400/60"
                      : "border border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700 hover:text-slate-100"
                }`}
              >
                <span>{cat.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] ${
                    isActive
                      ? "bg-slate-950/15 text-slate-900"
                      : isLibrary && count > 0
                        ? "text-emerald-300"
                        : "text-slate-500"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search drops, creators…"
            aria-label="Search drops and creators"
            className="w-full rounded-xl border border-slate-800 bg-slate-900/70 py-2 pl-9 pr-8 text-xs text-slate-100 placeholder:text-slate-500 transition focus:border-amber-400/50 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-slate-400 hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
