import { useCallback, useEffect, useState } from "react";

export type AboutPart = "start" | "advanced";

function partOf(hash: string): AboutPart | null {
  if (hash === "#about") return "start";
  return hash === "#about/advanced" ? "advanced" : null;
}

/** "What is this?" has its own address, `#about` or `#about/advanced`, so people can share it. */
export function useAbout() {
  const [part, setPart] = useState(() => partOf(window.location.hash));
  useEffect(() => {
    const read = () => setPart(partOf(window.location.hash));
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  const close = useCallback(() => {
    if (!partOf(window.location.hash)) return;
    const { pathname, search } = window.location;
    window.history.pushState(null, "", pathname + search);
    setPart(null);
    window.scrollTo(0, 0);
  }, []);
  return { part, close };
}
