import type { Metadata } from "next";
import BehaviourTabs from "@/components/BehaviourTabs";
import NextLink from "@/components/NextLink";
import PageHero from "@/components/PageHero";
import { T } from "@/lib/content";

export const metadata: Metadata = {
  title: "Behaviour insights · HANA NetraIQ Lite",
  description: T.behSub,
};

export default function BehaviourPage() {
  return (
    <>
      <PageHero eyebrow={T.behEyebrow} title={T.behTitle} sub={T.behSub} />
      <section className="sec">
        <div className="wrap">
          <BehaviourTabs />
        </div>
      </section>
      <NextLink href="/features" label={T.navFeatures} />
    </>
  );
}
