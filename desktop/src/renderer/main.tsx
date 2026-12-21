import "@fontsource/plus-jakarta-sans/400.css";
import "@fontsource/plus-jakarta-sans/500.css";
import "@fontsource/plus-jakarta-sans/600.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "@fontsource/plus-jakarta-sans/800.css";
import "@fontsource/noto-sans-gujarati/400.css";
import "@fontsource/noto-sans-gujarati/600.css";
import "./globals.css";
import "./lib/data";
import { createRoot } from "react-dom/client";
import App from "./App";
import { PrefsProvider } from "./lib/prefs";
import { ToastProvider } from "./components/ui/Toast";
import { THEME_KEY } from "./lib/theme";

try {
  const t = localStorage.getItem(THEME_KEY);
  document.documentElement.dataset.theme = t === "dark" || t === "light" ? t : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
} catch { /* default */ }

createRoot(document.getElementById("root")!).render(
  <PrefsProvider><ToastProvider><App /></ToastProvider></PrefsProvider>,
);
