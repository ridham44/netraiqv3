"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

// Same storage key and values as the dashboard (web/lib/theme.ts).
export const THEME_KEY = "netraiq-theme";
export type Theme = "light" | "dark";

// Runs in <head> before first paint so the page never flashes the wrong theme. `?theme=` overrides and is saved.
// It also adds the "js" class that the reveal-on-scroll CSS depends on.
export const PRE_PAINT_SCRIPT = `try{var d=document.documentElement;d.classList.add("js");var q=new URLSearchParams(location.search);if(q.get("theme"))localStorage.setItem("${THEME_KEY}",q.get("theme"));var t=localStorage.getItem("${THEME_KEY}");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";d.dataset.theme=t}catch(e){}`;

const store = {
  set(v: string) {
    try {
      localStorage.setItem(THEME_KEY, v);
    } catch {
      /* storage blocked: the theme just is not remembered */
    }
  },
};

const ThemeContext = createContext<{ theme: Theme; toggle: () => void }>({ theme: "light", toggle: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>("light");

  // take over what the pre-paint script chose, and save it (like the old script did on load)
  useEffect(() => {
    const t: Theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    setTheme(t);
    store.set(t);
  }, []);

  const toggle = useCallback(() => {
    setTheme((cur) => {
      const next: Theme = cur === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      store.set(next);
      return next;
    });
  }, []);

  const value = useMemo(() => ({ theme, toggle }), [theme, toggle]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
