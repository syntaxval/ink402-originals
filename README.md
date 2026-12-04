# ink402

Permissionless HTTP 402 content paywalls, forensic **Autographs**, and Ledger-governed spending budgets on **Stellar (Soroban + USDC)**.

## Architecture & Roadmap

See [`docs/architecture.md`](./docs/architecture.md) for the complete architecture, decisions log, and 4-milestone MVP roadmap.

## Workspace Layout

```text
apps/
  web/              # Vite + React 19 + Tailwind CSS v4 frontend & Live Testnet Demo
  api/              # Node + Hono + Zod + Drizzle x402 Resource Server
packages/
  shared/           # Shared Zod schemas, x402 types, pricing & catalog models
  signers/          # Unified AppSigner interface (SessionKey, Passkey, Ledger DMK)
docs/
  architecture.md   # Living architecture specification & decisions log
```

## Quick Start (Local Dev)

```bash
# 1. Start PostgreSQL (optional — API falls back to in-memory store if DATABASE_URL is unset)
docker compose up -d

# 2. Install dependencies
pnpm install

# 3. Run API + Web in parallel
pnpm dev
```

- **Web UI:** http://localhost:5173
- **API Server:** http://localhost:4020

## Scripts

- `pnpm dev` — Run `apps/api` and `apps/web` concurrently
- `pnpm test` — Run Vitest test suites across all packages
- `pnpm typecheck` — Run TypeScript typechecking across all packages
- `pnpm lint` — Run Biome lint & format checks
- `pnpm build` — Build all packages and apps
