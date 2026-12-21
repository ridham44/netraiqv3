import type { Metadata, Viewport } from "next";
import { Noto_Sans_Gujarati, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import Nav from "@/components/Nav";
import { ToastProvider } from "@/components/ui/Toast";
import { PrefsProvider } from "@/lib/prefs";
import { NotificationsProvider } from "@/lib/notifications";
import { MeProvider } from "@/lib/me";
import CompanyGate from "@/components/CompanyGate";
import { themeScript } from "@/lib/theme";

// HANA type: Plus Jakarta Sans; Noto Sans Gujarati covers the Gujarati language switch.
const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-jakarta", display: "swap" });
const gujarati = Noto_Sans_Gujarati({ subsets: ["gujarati"], variable: "--font-noto-gujarati", display: "swap" });

export const metadata: Metadata = {
  title: { default: "HANA NetraIQ Lite", template: "%s · HANA NetraIQ Lite" },
  description: "HANA NetraIQ Lite: AI video analytics for workplaces: team behaviour, safety notifications and reports.",
  icons: {
    icon: [{ url: "/favicon.ico", sizes: "any" }, { url: "/netraiq-icon.svg", type: "image/svg+xml" }],
    apple: "/apple-touch-icon.png",
  },
};
export const viewport: Viewport = {
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#520380" }, { media: "(prefers-color-scheme: dark)", color: "#1f0538" }],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${jakarta.variable} ${gujarati.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body className="min-h-screen">
        <PrefsProvider>
        <MeProvider>
        <NotificationsProvider>
        <ToastProvider>
          <Nav />
          <div className="lg:pt-14 lg:pl-64">
            <main className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8"><CompanyGate>{children}</CompanyGate></main>
          </div>
        </ToastProvider>
        </NotificationsProvider>
        </MeProvider>
        </PrefsProvider>
      </body>
    </html>
  );
}
