import type { Metadata } from "next";
import Band from "@/components/Band";
import NextLink from "@/components/NextLink";
import PageHero from "@/components/PageHero";
import Reveal from "@/components/Reveal";
import { T } from "@/lib/content";

export const metadata: Metadata = {
  title: "How it works · HANA NetraIQ Lite",
  description: T.howSub,
};

export default function HowItWorksPage() {
  return (
    <>
      <PageHero eyebrow={T.howEyebrow} title={T.howTitle} sub={T.howSub} />
      <section className="sec">
        <div className="wrap">
          <Reveal as="ol" className="steps" id="steps">
            {T.steps.map(([h, p], i) => (
              <li key={h}><span className="n">{i + 1}</span><h3>{h}</h3><p>{p}</p></li>
            ))}
          </Reveal>
        </div>
      </section>
      <Band />
      <NextLink href="/guide" label={T.navGuide} />
    </>
  );
}
