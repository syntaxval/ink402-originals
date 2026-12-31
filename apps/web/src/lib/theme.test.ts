import { describe, expect, it } from "vitest";
import { isTheme, nextTheme } from "./theme.js";

describe("theme", () => {
  it("steps through system, day and night", () => {
    expect(nextTheme("system")).toBe("light");
    expect(nextTheme("light")).toBe("dark");
    expect(nextTheme("dark")).toBe("system");
  });

  it("ignores a stored value it doesn't know", () => {
    expect(isTheme("dark")).toBe(true);
    expect(isTheme("sepia")).toBe(false);
  });
});
