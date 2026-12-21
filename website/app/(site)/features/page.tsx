import type { Metadata } from "next";
import AlertsPreview from "@/components/AlertsPreview";
import Icon from "@/components/Icon";
import NextLink from "@/components/NextLink";
import PageHero from "@/components/PageHero";
import SpotlightCard from "@/components/SpotlightCard";
import { T } from "@/lib/content";

export const metadata: Metadata = {
  title: "Features and alerts · HANA NetraIQ Lite",
  description: "The signals behind the behaviour insights, and the alerts your team receives from HANA NetraIQ Lite.",
};

export default function FeaturesPage() {
  return (
    <>
      <PageHero eyebrow={T.featEyebrow} title={T.featTitle} sub={T.featSub} />
      <section className="sec">
        <div className="wrap">
          <div className="bento" id="bento">
            {T.features.map(([label, icon, title, points]) => (
              <SpotlightCard key={label}>
                <span className="ic"><Icon name={icon} /></span>
                <span className="tag">{label}</span>
                <h3>{title}</h3>
                <ul>{points.map((p) => <li key={p}>{p}</li>)}</ul>
              </SpotlightCard>
            ))}
          </div>
        </div>
      </section>
      <AlertsPreview />
      <NextLink href="/how-it-works" label={T.navHow} />
    </>
  );
}
