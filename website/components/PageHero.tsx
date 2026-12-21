import Reveal from "./Reveal";

// Title block at the top of every inner page.
export default function PageHero({ eyebrow, title, sub }: { eyebrow: string; title: string; sub?: string }) {
  return (
    <section className="page-hero">
      <div className="hero-bg" aria-hidden="true"><div className="glow g1"></div><div className="glow g2"></div><div className="grid-bg"></div></div>
      <div className="wrap">
        <Reveal className="head">
          <p className="eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          {sub && <p className="sub">{sub}</p>}
        </Reveal>
      </div>
    </section>
  );
}
