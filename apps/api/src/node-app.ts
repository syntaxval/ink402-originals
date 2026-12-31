import { createApp } from "./app.js";
import { MemoryStore } from "./memory-store.js";
import { nodePlatform } from "./node-platform.js";
import { PostgresStore } from "./postgres-store.js";
import { StellarTestnetRelayer } from "./stellar-testnet.js";

/** The full app on your own machine. `worker.ts` is the public demo. */
export function createNodeApp(
  mode: "live" | "simulated" = process.env.INK402_MODE === "simulated" ? "simulated" : "live",
) {
  const usePostgres = mode === "live" || process.env.INK402_SIM_PERSIST === "1";
  const store = usePostgres ? new PostgresStore() : new MemoryStore();
  return createApp({
    store,
    platform: { ...nodePlatform, persistence: usePostgres ? "postgresql" : "memory" },
    relayer: mode === "live" ? new StellarTestnetRelayer(store) : null,
  });
}
