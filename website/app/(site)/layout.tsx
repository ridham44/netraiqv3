import Footer from "@/components/Footer";
import Header from "@/components/Header";
import IconSprite from "@/components/IconSprite";

// Shared chrome for every page of the site: header, footer and the icon sprite.
export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Header />
      <main id="top">{children}</main>
      <Footer />
      <IconSprite />
    </>
  );
}
