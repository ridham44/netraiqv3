import type { Metadata } from "next";
import ClosingCta from "@/components/ClosingCta";
import Icon from "@/components/Icon";
import PageHero from "@/components/PageHero";
import Reveal from "@/components/Reveal";
import { T } from "@/lib/content";

export const metadata: Metadata = {
  title: "FAQ · HANA NetraIQ Lite",
  description: "Answers to common questions about HANA NetraIQ Lite: cameras, privacy, the edge device and setup.",
};

export default function FaqPage() {
  return (
    <>
      <PageHero eyebrow={T.faqEyebrow} title={T.faqTitle} />
      <section className="sec">
        <div className="wrap faq-in">
          <Reveal className="faq" id="faqList">
            {T.faq.map(([q, a], i) => (
              <details key={q} open={i === 0}>
                <summary>{q}<Icon name="plus" /></summary>
                <p>{a}</p>
              </details>
            ))}
          </Reveal>
        </div>
      </section>
      <ClosingCta />
    </>
  );
}
