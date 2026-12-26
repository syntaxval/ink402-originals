import { useCallback, useState } from "react";

/**
 * Lightweight, synchronous localStorage-backed state hook.
 * Reads on initial render (zero hydration flash) and persists on every update.
 */
export function usePersistedState<T extends string>(
  key: string,
  defaultValue: T,
  isValid: (value: string) => value is T,
): [T, (next: T | ((prev: T) => T)) => void] {
  const [state, setState] = useState<T>(() => {
    if (typeof window === "undefined") return defaultValue;
    try {
      const raw = window.localStorage.getItem(key);
      if (raw !== null && isValid(raw)) {
        return raw;
      }
    } catch {
      // Ignore storage errors (e.g. private browsing)
    }
    return defaultValue;
  });

  const setPersisted = useCallback(
    (next: T | ((prev: T) => T)) => {
      setState((prev) => {
        const resolved = typeof next === "function" ? next(prev) : next;
        if (typeof window !== "undefined") {
          try {
            window.localStorage.setItem(key, resolved);
          } catch {
            // Ignore storage errors
          }
        }
        return resolved;
      });
    },
    [key],
  );

  return [state, setPersisted];
}
