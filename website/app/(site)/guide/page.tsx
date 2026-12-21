import type { Metadata } from "next";
import ClosingCta from "@/components/ClosingCta";
import DemoVideo from "@/components/DemoVideo";
import Icon from "@/components/Icon";
import PageHero from "@/components/PageHero";
import Reveal from "@/components/Reveal";
import { T, type GuidePage } from "@/lib/content";

export const metadata: Metadata = {
  title: "How to use · HANA NetraIQ Lite",
  description: T.guideSub,
};

function PageCards({ label, pages, cols = 3 }: { label: string; pages: readonly GuidePage[]; cols?: 3 | 4 }) {
  return (
    <>
      <h3 className="group-label">{label}</h3>
      <Reveal className={cols === 4 ? "gpages four" : "gpages"}>
        {pages.map(([name, icon, what, tip]) => (
          <article key={name}>
            <span className="ic"><Icon name={icon} /></span>
            <h3>{name}</h3>
            <p>{what}</p>
            <p className="tip"><b>{T.tipLabel}</b>{tip}</p>
          </article>
        ))}
      </Reveal>
    </>
  );
}

export default function GuidePage() {
  return (
    <>
      <PageHero eyebrow={T.guideEyebrow} title={T.guideTitle} sub={T.guideSub} />

      <section className="sec">
        <div className="wrap">
          <Reveal className="head">
            <p className="eyebrow">{T.videoEyebrow}</p>
            <h2>{T.videoTitle}</h2>
            <p className="sub">{T.videoSub}</p>
          </Reveal>
          <Reveal><DemoVideo chapters /></Reveal>
        </div>
      </section>

      <section className="sec tint" id="start">
        <div className="wrap">
          <Reveal className="head center">
            <p className="eyebrow">{T.startEyebrow}</p>
            <h2>{T.startTitle}</h2>
            <p className="sub">{T.startSub}</p>
          </Reveal>
          <Reveal as="ol" className="timeline">
            {T.guideSteps.map(([h, p, where], i) => (
              <li key={h}>
                <span className="n">{i + 1}</span>
                <div>
                  <span className="where">{where}</span>
                  <h3>{h}</h3>
                  <p>{p}</p>
                </div>
              </li>
            ))}
          </Reveal>
        </div>
      </section>

      <section className="sec" id="pages">
        <div className="wrap">
          <Reveal className="head">
            <p className="eyebrow">{T.pagesEyebrow}</p>
            <h2>{T.pagesTitle}</h2>
            <p className="sub">{T.pagesSub}</p>
          </Reveal>
          <PageCards label={T.monitorLabel} pages={T.guideMonitor} />
          <PageCards label={T.manageLabel} pages={T.guideManage} cols={4} />
        </div>
      </section>

      <section className="sec tint">
        <div className="wrap">
          <Reveal className="head center">
            <p className="eyebrow">{T.dayEyebrow}</p>
            <h2>{T.dayTitle}</h2>
          </Reveal>
          <Reveal className="day">
            {T.guideDay.map(([icon, h, p], i) => (
              <article key={h}>
                <span className="ic"><Icon name={icon} /></span>
                <small>{String(i + 1).padStart(2, "0")}</small>
                <h3>{h}</h3>
                <p>{p}</p>
              </article>
            ))}
          </Reveal>
        </div>
      </section>

      <section className="sec">
        <div className="wrap faq-in">
          <Reveal className="head center">
            <p className="eyebrow">{T.troubleEyebrow}</p>
            <h2>{T.troubleTitle}</h2>
          </Reveal>
          <Reveal className="faq">
            {T.guideTrouble.map(([q, a], i) => (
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
