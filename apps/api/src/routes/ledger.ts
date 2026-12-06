import { Hono } from "hono";
import type { StellarTestnetRelayer } from "../stellar-testnet.js";

export function createLedgerRouter(deps: {
  relayer: StellarTestnetRelayer | null;
  mode: "live" | "simulated";
  seededSlugs: string[];
  ensureSeeded: () => Promise<void>;
}) {
  const { relayer, mode, seededSlugs, ensureSeeded } = deps;
  const router = new Hono();

  router.get("/ledger/status/:address", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "Ledger mode requires live Stellar Testnet" }, 400);
    }
    const status = await relayer.getLedgerStatus(c.req.param("address"), seededSlugs);
    return c.json(status);
  });

  router.post("/ledger/prepare-trustline", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "Ledger mode requires live Stellar Testnet" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as { address?: unknown } | null;
    const address = typeof body?.address === "string" ? body.address.trim() : "";
    if (!address.startsWith("G")) {
      return c.json({ error: "Valid Stellar G... Ledger address required" }, 400);
    }
    try {
      const prepared = await relayer.prepareLedgerTrustline(address, seededSlugs);
      return c.json(prepared);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to prepare trustline" },
        500,
      );
    }
  });

  router.post("/ledger/complete-trustline", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "Ledger mode requires live Stellar Testnet" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as {
      address?: unknown;
      signedTxXdr?: unknown;
    } | null;
    const address = typeof body?.address === "string" ? body.address.trim() : "";
    const signedTxXdr = typeof body?.signedTxXdr === "string" ? body.signedTxXdr.trim() : "";
    if (!address.startsWith("G") || !signedTxXdr) {
      return c.json({ error: "address and signedTxXdr are required" }, 400);
    }
    try {
      const result = await relayer.completeLedgerTrustline({
        address,
        signedTxXdr,
        creatorSlugs: seededSlugs,
        initialUsdc: "500.00",
      });
      return c.json(result, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to complete trustline" },
        500,
      );
    }
  });

  router.post("/budget/prepare", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "BudgetVault requires live Stellar Testnet" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as {
      ledgerAddress?: unknown;
      totalCapUsdc?: unknown;
      perTxCapUsdc?: unknown;
    } | null;
    const ledgerAddress = typeof body?.ledgerAddress === "string" ? body.ledgerAddress.trim() : "";
    const totalCapUsdc = typeof body?.totalCapUsdc === "string" ? body.totalCapUsdc.trim() : "";
    const perTxCapUsdc = typeof body?.perTxCapUsdc === "string" ? body.perTxCapUsdc.trim() : "";
    if (
      !ledgerAddress.startsWith("G") ||
      !/^\d+(\.\d{1,7})?$/.test(totalCapUsdc) ||
      !/^\d+(\.\d{1,7})?$/.test(perTxCapUsdc)
    ) {
      return c.json({ error: "Valid ledgerAddress, totalCapUsdc, and perTxCapUsdc required" }, 400);
    }
    try {
      const prepared = await relayer.prepareBudgetApprovalTx({
        ledgerAddress,
        totalCapUsdc,
        perTxCapUsdc,
        creatorSlugs: seededSlugs,
      });
      return c.json(prepared);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to prepare budget approval" },
        500,
      );
    }
  });

  router.post("/budget/activate", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "BudgetVault requires live Stellar Testnet" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as {
      signedApprovalTxXdr?: unknown;
      ledgerAddress?: unknown;
      totalCapUsdc?: unknown;
      perTxCapUsdc?: unknown;
      durationHours?: unknown;
    } | null;
    const signedApprovalTxXdr =
      typeof body?.signedApprovalTxXdr === "string" ? body.signedApprovalTxXdr.trim() : "";
    const ledgerAddress = typeof body?.ledgerAddress === "string" ? body.ledgerAddress.trim() : "";
    const totalCapUsdc = typeof body?.totalCapUsdc === "string" ? body.totalCapUsdc.trim() : "";
    const perTxCapUsdc = typeof body?.perTxCapUsdc === "string" ? body.perTxCapUsdc.trim() : "";
    const durationHours =
      typeof body?.durationHours === "number" && body.durationHours > 0 ? body.durationHours : 24;

    if (!signedApprovalTxXdr || !ledgerAddress.startsWith("G")) {
      return c.json({ error: "signedApprovalTxXdr and ledgerAddress are required" }, 400);
    }
    try {
      const activated = await relayer.activateBudgetVault({
        signedApprovalTxXdr,
        ledgerAddress,
        totalCapUsdc,
        perTxCapUsdc,
        durationHours,
        creatorSlugs: seededSlugs,
      });
      return c.json(activated, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to activate BudgetVault" },
        500,
      );
    }
  });

  router.get("/budget/:agentAddress", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ active: false });
    }
    const policy = await relayer.getBudgetPolicy(c.req.param("agentAddress"), seededSlugs);
    if (!policy) return c.json({ active: false }, 404);
    return c.json({ active: policy.active, policy });
  });

  return router;
}
