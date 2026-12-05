# `ink402` — UI / UX / CX Redesign Plan

> Living product & interface plan. Goal: **"Apple Pay / Gumroad simplicity on the surface, alien technology quietly powering it underneath."**

---

## Core Design Principles

1. **Familiar Buyer UX:** Buying paywalled content should feel effortless and familiar (Substack / Gumroad / Bandcamp / Apple Pay). Casual buyers should never have to decode jargon like *Soroban*, *XDR*, *FeeBump*, or *SHA-256* just to buy a recipe or video.
2. **Empowering Creator Experience (CX):** Publishing, editing, pricing, and managing content should feel calm, clear, and transparent (*"You keep 98% + 100% of fan tips"*).
3. **Progressive "Alien Tech" Reveal (DX / Power Users):** Hardware governance (Ledger), AI Agent Budgets, live HTTP `402` protocol inspection, and Forensic Leak Verification stay 1 click away behind clean tabs / a `</> Dev` toggle instead of crowding the main storefront.

---

## Top-to-Bottom Layout Plan (Row by Row)

### Row 1 — Minimal Top Navigation Bar
- **Left:** Clean `ink402` wordmark + 3 simple top-level views:
  - **Explore** (Buyer storefront)
  - **Studio** (Creator Experience — publish & manage items)
  - **Verify Leak** (Forensic Autograph checker)
- **Right:**
  - Single unified **Wallet Pill** (e.g., `Touch ID · $498.50`) opening a clean **Wallet Switcher popover**:
    - *Touch ID Passkey* (`C...` smart account)
    - *Demo Pocket* (`G...` 0-XLM account)
    - *Ledger Hardware* (WebHID Nano S / X)
    - *AI Agent Budget* (Soroban `BudgetVault` session key)
  - Subtle **`</> Dev`** toggle button to show/hide the HTTP 402 trace inspector & Soroban contract explorer pills.

### Row 2 — Compact Editorial Hero & Discovery Bar
- Replace the developer milestone banner with a crisp human-facing tagline + 3 trust badges (*"1-tap Touch ID unlock · 0% fee on tips · Download & keep forever"*).
- Category filter pills (**All · Photos · Videos · Audio · Recipes & Essays · Agent APIs**) + live search input (`GET /api/catalog?q=`).

### Row 3 — Visual-First Content Cards
- Edge-to-edge blurred preview / video poster / audio badge, crisp title, creator byline, and clean price tag (`$0.50`, `Pay what you want`, `Price drops in 7s`, `1-of-1 Auction · $1.25`).
- **Progressive disclosure:**
  - Tip selector tucked behind a subtle *"Add a tip ♥"* toggle (auto-expanded on PWYW items).
  - SHA-256 hashes, atomic split details, and Stellar Explorer links tucked inside a collapsible **"Receipt & Provenance"** drawer on unlocked cards so photos, `<video>`, `<audio>`, and recipes shine cleanly.

### Row 4 — Dedicated Creator Studio (CX + Content Management CRUD)
- Clean two-tab Studio: **Publish New** and **Manage My Items**.
- Plain-English pricing cards (*Fixed Price*, *Pay What You Want*, *Price Drop / Dutch*, *1-of-1 Exclusive Auction*).
- **Creator CRUD (Safe Commerce Model):**
  - **Edit** title, summary, preview, or price for future buyers.
  - **Unpublish / Archive (Soft Delete):** Removes item from public storefront so no new sales occur, while preserving existing buyers' entitlements and re-download access.
  - **Versioning (Future):** Publish v2 updates while preserving historical `original_sha256` proofs.

### Row 5 — "Under the Hood" (Power User & Developer Mode)
- **Verify Leak** tab: Drag-and-drop Photo / Video / Audio forensic matcher.
- **`</> Dev` Drawer:** Live HTTP `402` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE` trace inspector + clickable Soroban contract links (`Ink402Splitter`, `PasskeyAccount`, `Ink402BudgetVault`, `Ink402EnglishAuction`).

---

## Privacy & Protocol Backlog Notes (Discovered During Review)
- **On-Chain Purchase Privacy (Salted Item Commitments):** Replace plaintext `item_slug` in Soroban contract calls (`Ink402Splitter.pay`, `BudgetVault.spend`, `EnglishAuction`) and classic memos with a per-purchase salted hash `SHA-256(item_slug || random_16byte_salt)` so Stellar Expert never leaks *what* a user purchased, while preserving cryptographic proof when `(item_slug, salt)` is revealed.
