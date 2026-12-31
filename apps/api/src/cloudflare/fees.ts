const HORIZON = "https://horizon-testnet.stellar.org/fee_stats";

interface FeeStats {
  last_ledger: string;
  last_ledger_base_fee: string;
  ledger_capacity_usage: string;
  fee_charged: Record<"p50" | "p80" | "p95" | "max", string>;
}

/** What transactions on Stellar's test network paid in the last few ledgers, as JSON for an agent. */
export async function readFees(ask: typeof fetch = fetch): Promise<string> {
  const response = await ask(HORIZON, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Horizon answered ${response.status}`);
  const { fee_charged: charged, ...last } = (await response.json()) as FeeStats;
  return JSON.stringify(
    {
      feed: "stellar-fees",
      network: "stellar:testnet",
      source: HORIZON,
      readAt: new Date().toISOString(),
      ledger: Number(last.last_ledger),
      ledgerUsage: Number(last.ledger_capacity_usage),
      unit: "stroops per operation",
      baseFee: Number(last.last_ledger_base_fee),
      paid: {
        p50: Number(charged.p50),
        p80: Number(charged.p80),
        p95: Number(charged.p95),
        max: Number(charged.max),
      },
    },
    null,
    2,
  );
}
