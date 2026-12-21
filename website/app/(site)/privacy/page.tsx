import type { Metadata } from "next";
import Icon from "@/components/Icon";
import NextLink from "@/components/NextLink";
import PageHero from "@/components/PageHero";
import Reveal from "@/components/Reveal";
import { T, type IconName } from "@/lib/content";

export const metadata: Metadata = {
  title: "Privacy · HANA NetraIQ Lite",
  description: "How HANA NetraIQ Lite is built with privacy in mind: anonymous reports, on-site AI and outgoing connections only.",
};

const PRIVACY_ICONS: IconName[] = ["eyeoff", "building", "lock", "outbound"];

export default function PrivacyPage() {
  return (
    <>
      <PageHero eyebrow={T.privEyebrow} title={T.privTitle} />
      <section className="sec">
        <div className="wrap">
          <Reveal className="cards" id="privCards">
            {T.privacy.map(([h, p], i) => (
              <article key={h}><span className="ic"><Icon name={PRIVACY_ICONS[i]} /></span><h3>{h}</h3><p>{p}</p></article>
            ))}
          </Reveal>
        </div>
      </section>
      <NextLink href="/faq" label={T.navFaq} />
    </>
  );
}
