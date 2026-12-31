import { useLayoutEffect } from "react";
import { usePersistedState } from "./use-persisted-state.js";
import { STORAGE_KEYS } from "./wallet-storage.js";

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export const isTheme = (value: string): value is Theme =>
  (THEMES as readonly string[]).includes(value);

export const nextTheme = (theme: Theme): Theme =>
  THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length] ?? "system";

/** The colour of the browser's own bars, the same as the page's background. */
const BAR_COLORS = { light: "#f6f4ef", dark: "#020617" };

/** With "system" the stylesheet follows the system by itself, also when it changes. */
function applyTheme(theme: Theme): void {
  if (theme === "system") {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = theme;
  }
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const own = meta.media.includes("dark") ? "dark" : "light";
    meta.content = BAR_COLORS[theme === "system" ? own : theme];
  }
}

export function useTheme() {
  const [theme, setTheme] = usePersistedState<Theme>(STORAGE_KEYS.theme, "system", isTheme);
  useLayoutEffect(() => applyTheme(theme), [theme]);
  return [theme, setTheme] as const;
}
