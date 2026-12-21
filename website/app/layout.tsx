import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import { PRE_PAINT_SCRIPT, ThemeProvider } from "@/lib/theme";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
  variable: "--font-jakarta",
});

export const metadata: Metadata = {
  title: "HANA NetraIQ Lite – Organisational behaviour analytics",
  description: "HANA NetraIQ Lite turns the CCTV you already have into insight on how people use your workplace.",
};

export const viewport: Viewport = { themeColor: "#520380" };

// Root layout: fonts, theme and the pre-paint script. Header and footer live in (site)/layout.tsx so the 404 page can stand alone.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={jakarta.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PRE_PAINT_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
