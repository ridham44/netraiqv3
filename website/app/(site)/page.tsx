import Link from "next/link";
import Band from "@/components/Band";
import ClosingCta from "@/components/ClosingCta";
import DemoVideo from "@/components/DemoVideo";
import HeroPreview from "@/components/HeroPreview";
import Icon from "@/components/Icon";
import Reveal from "@/components/Reveal";
import { T, type IconName } from "@/lib/content";

// Home page: uses the content's own title and description (set in the root layout).
const CARDS: { href: string; icon: IconName; eyebrow: string; title: string; text?: string }[] = [
  { href: "/behaviour", icon: "activity", eyebrow: T.behEyebrow, title: T.behTitle, text: T.behSub },
  { href: "/features", icon: "scan", eyebrow: T.featEyebrow, title: T.featTitle, text: T.featSub },
  { href: "/features#alerts", icon: "bell", eyebrow: T.alertEyebrow, title: T.alertTitle, text: T.alertSub },
  { href: "/how-it-works", icon: "video", eyebrow: T.howEyebrow, title: T.howTitle, text: T.howSub },
  { href: "/privacy", icon: "shield", eyebrow: T.privEyebrow, title: T.privTitle, text: T.tick3 },
  { href: "/faq", icon: "report", eyebrow: T.faqEyebrow, title: T.faqTitle },
];

export default function HomePage() {
  return (
    <>
      <section className="hero">
        <div className="hero-bg" aria-hidden="true"><div className="glow g1"></div><div className="glow g2"></div><div className="grid-bg"></div></div>
        <div className="wrap hero-in">
          <Reveal className="hero-copy">
            <span className="badge"><span className="dot"></span><span>{T.badge}</span></span>
            <h1><span>{T.h1a}</span><span className="grad">{T.h1b}</span><span>{T.h1c}</span></h1>
            <p className="lead">{T.lead}</p>
            <div className="cta">
              <Link className="btn btn-lg" href="/behaviour"><span>{T.ctaMain}</span><Icon name="arrow" /></Link>
              <Link className="btn btn-lg btn-ghost" href="/features">{T.ctaSecond}</Link>
            </div>
            <ul className="ticks">
              {[T.tick1, T.tick2, T.tick3].map((t) => <li key={t}><Icon name="check" /><span>{t}</span></li>)}
            </ul>
          </Reveal>
          <HeroPreview />
        </div>
      </section>

      <Band />

      <section className="sec">
        <div className="wrap">
          <Reveal className="hl">
            {CARDS.map((c) => (
              <Link key={c.href} className="hl-card" href={c.href}>
                <span className="ic"><Icon name={c.icon} /></span>
                <small>{c.eyebrow}</small>
                <h3>{c.title}</h3>
                {c.text && <p>{c.text}</p>}
                <span className="more"><span>{T.learnMore}</span><Icon name="arrow" /></span>
              </Link>
            ))}
          </Reveal>
        </div>
      </section>

      <section className="sec tint">
        <div className="wrap demo-home">
          <Reveal className="head">
            <p className="eyebrow">{T.videoEyebrow}</p>
            <h2>{T.videoTitle}</h2>
            <p className="sub">{T.videoSub}</p>
            <div className="cta">
              <Link className="btn btn-lg" href="/guide"><span>{T.guideTitle}</span><Icon name="arrow" /></Link>
            </div>
          </Reveal>
          <Reveal><DemoVideo /></Reveal>
        </div>
      </section>

      <ClosingCta />
    </>
  );
}
