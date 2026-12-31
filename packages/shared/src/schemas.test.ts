import { describe, expect, it } from "vitest";
import {
  atomicUnitsToUsdc,
  calculateCurrentPriceUsdc,
  recentPricesUsdc,
  usdcToAtomicUnits,
} from "./schemas.js";

describe("USDC atomic unit conversion", () => {
  it("converts decimal USDC strings into 7-decimal Stellar atomic units", () => {
    expect(usdcToAtomicUnits("0.10")).toBe("1000000");
    expect(usdcToAtomicUnits("0.50")).toBe("5000000");
    expect(usdcToAtomicUnits("1")).toBe("10000000");
    expect(usdcToAtomicUnits("12.3456789")).toBe("123456789");
  });

  it("formats atomic units back into human-readable USDC strings", () => {
    expect(atomicUnitsToUsdc("1000000")).toBe("0.10");
    expect(atomicUnitsToUsdc("5000000")).toBe("0.50");
    expect(atomicUnitsToUsdc("123450000")).toBe("12.345");
  });
});

describe("calculateCurrentPriceUsdc", () => {
  it("returns normalized price for fixed pricing", () => {
    expect(calculateCurrentPriceUsdc({ type: "fixed", priceUsdc: "0.5" })).toBe("0.50");
  });

  it("decays hourly for Dutch auctions and respects floor price", () => {
    const startedAtIso = "2026-12-04T12:00:00.000Z";
    const rule = {
      type: "dutch" as const,
      startPriceUsdc: "10.00",
      floorPriceUsdc: "1.00",
      dropPerHourUsdc: "2.00",
      startedAtIso,
    };

    expect(calculateCurrentPriceUsdc(rule, new Date("2026-12-04T12:30:00.000Z"))).toBe("10.00");
    expect(calculateCurrentPriceUsdc(rule, new Date("2026-12-04T14:00:00.000Z"))).toBe("6.00");
    expect(calculateCurrentPriceUsdc(rule, new Date("2026-12-04T23:00:00.000Z"))).toBe("1.00");
  });
});

describe("a price drop that starts over", () => {
  const rule = {
    type: "dutch" as const,
    startPriceUsdc: "1.00",
    floorPriceUsdc: "0.10",
    dropPerHourUsdc: "0.10",
    intervalSeconds: 60,
    repeatsEverySeconds: 600,
    startedAtIso: "2026-12-31T00:00:00.000Z",
  };
  const at = (time: string) => new Date(`2026-12-31T${time}.000Z`);

  it("falls to the lowest price and goes back to the start", () => {
    expect(calculateCurrentPriceUsdc(rule, at("05:00:59"))).toBe("1.00");
    expect(calculateCurrentPriceUsdc(rule, at("05:03:00"))).toBe("0.70");
    expect(calculateCurrentPriceUsdc(rule, at("05:09:59"))).toBe("0.10");
    expect(calculateCurrentPriceUsdc(rule, at("05:10:00"))).toBe("1.00");
  });

  it("remembers the prices of the last two minutes", () => {
    expect(recentPricesUsdc(rule, at("05:03:01"))).toEqual(["0.70", "0.80", "0.90"]);
    expect(recentPricesUsdc(rule, at("05:10:30"))).toEqual(["1.00", "0.10", "0.20"]);
    expect(recentPricesUsdc({ type: "fixed", priceUsdc: "0.50" })).toEqual(["0.50"]);
  });
});
