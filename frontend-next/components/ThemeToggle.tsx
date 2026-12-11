"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

export type Theme = "dark" | "light";
export const THEME_CHANGE_EVENT = "eoc:theme-change";

export function readStoredTheme(): Theme {
  if (typeof document === "undefined") return "dark";
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "light" || attr === "dark") return attr;
  try {
    return localStorage.getItem("theme") === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function setAppTheme(next: Theme) {
  document.documentElement.setAttribute("data-theme", next);
  try {
    localStorage.setItem("theme", next);
  } catch {
    /* localStorage unavailable — theme just won't persist */
  }
  window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: next }));
}

export function useAppTheme(): [Theme, (next?: Theme) => void] {
  const [theme, setTheme] = useState<Theme>("dark");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTheme(readStoredTheme());
    const onTheme = () => setTheme(readStoredTheme());
    window.addEventListener(THEME_CHANGE_EVENT, onTheme);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onTheme);
  }, []);

  function toggle(explicit?: Theme) {
    const next: Theme = explicit ?? (theme === "dark" ? "light" : "dark");
    setTheme(next);
    setAppTheme(next);
  }

  return [theme, toggle];
}

export default function ThemeToggle() {
  const [theme, toggle] = useAppTheme();

  return (
    <button
      type="button"
      onClick={() => toggle()}
      aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-console-on-surface-variant transition-colors hover:bg-console-surface-bright/50 hover:text-console-on-surface active:scale-95"
    >
      {theme === "dark" ? (
        <Moon className="h-[18px] w-[18px]" strokeWidth={1.75} />
      ) : (
        <Sun className="h-[18px] w-[18px]" strokeWidth={1.75} />
      )}
    </button>
  );
}
