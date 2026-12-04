import { describe, expect, it } from "vitest";
import { atomicUnitsToUsdc, calculateCurrentPriceUsdc, usdcToAtomicUnits } from "./schemas.js";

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
