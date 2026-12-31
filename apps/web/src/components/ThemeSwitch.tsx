import { Monitor, Moon, Sun } from "lucide-react";
import { nextTheme, THEMES, useTheme } from "../lib/theme.js";

const LOOK = {
  system: { label: "System", Icon: Monitor },
  light: { label: "Day", Icon: Sun },
  dark: { label: "Night", Icon: Moon },
};

/** All three choices side by side. On phones, one button that steps through them. */
export function ThemeSwitch() {
  const [theme, setTheme] = useTheme();
  const current = LOOK[theme];
  const next = nextTheme(theme);

  return (
    <>
      <button
        type="button"
        onClick={() => setTheme(next)}
        aria-label={`Theme: ${current.label}. Switch to ${LOOK[next].label}`}
        className="inline-flex cursor-pointer items-center rounded-xl border border-slate-800 bg-slate-900/60 px-2.5 py-2 text-slate-400 transition hover:border-slate-700 hover:text-slate-200 sm:hidden"
      >
        <current.Icon className="h-4 w-4" />
      </button>

      <fieldset className="hidden items-center rounded-xl border border-slate-800/90 bg-slate-900/80 p-1 sm:flex">
        <legend className="sr-only">Theme</legend>
        {THEMES.map((choice) => {
          const { label, Icon } = LOOK[choice];
          return (
            <label
              key={choice}
              title={label}
              className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:text-slate-200 has-checked:bg-slate-800 has-checked:text-slate-50 has-focus-visible:ring-2 has-focus-visible:ring-amber-400/70"
            >
              <input
                type="radio"
                name="theme"
                value={choice}
                checked={theme === choice}
                onChange={() => setTheme(choice)}
                className="sr-only"
              />
              <Icon aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="sr-only">{label}</span>
            </label>
          );
        })}
      </fieldset>
    </>
  );
}
