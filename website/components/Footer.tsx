import Link from "next/link";
import { T } from "@/lib/content";
import { ALERTS_HREF, NAV } from "@/lib/site";
import Year from "./Year";

export default function Footer() {
  return (
    <footer>
      <div className="wrap foot">
        <div className="foot-brand">
          <span className="brand small">
            <img src="/assets/netraiq-mark-256.png" alt="" width={34} height={34} />
            <span className="wordmark"><em>HANA</em> NetraIQ<b>Lite</b></span>
          </span>
          <p>{T.footTag}</p>
        </div>
        <div className="foot-col" role="navigation" aria-label="Site map">
          <h4>{T.footProduct}</h4>
          {NAV.slice(0, 3).map((n) => <Link key={n.href} href={n.href}>{n.label}</Link>)}
          <Link href={ALERTS_HREF}>{T.navAlerts}</Link>
          {NAV.slice(3).map((n) => <Link key={n.href} href={n.href}>{n.label}</Link>)}
        </div>
      </div>
      <div className="wrap foot-bottom">
        <span>© <Year /> HANA NetraIQ Lite. {T.footer}</span>
        <a className="hana-credit" href="https://hanaplatform.com" target="_blank" rel="noopener" aria-label="HANA Platform">
          A HANA Platform product
          <img className="hp-light" src="/assets/hana-platform.png" alt="HANA Platform" width={1500} height={137} />
          <img className="hp-dark" src="/assets/hana-platform-white.png" alt="" width={1500} height={137} />
        </a>
        <a href="#top">{T.backTop}</a>
      </div>
    </footer>
  );
}
