import { T } from "@/lib/content";
import Icon from "./Icon";
import LivePeople from "./LivePeople";
import OccupancyChart from "./OccupancyChart";
import Reveal from "./Reveal";

// Illustrative dashboard preview in the home hero.
export default function HeroPreview() {
  return (
    <Reveal className="hero-visual" aria-hidden="true">
      <div className="app">
        <div className="app-top"><i></i><i></i><i></i><span className="url">netraiq · <span>{T.mockTitle}</span></span></div>
        <div className="app-body">
          <aside className="app-side">
            <img src="/assets/netraiq-mark-256.png" alt="" width={28} height={28} />
            <span className="on"><Icon name="grid" /><em>{T.navDash}</em></span>
            <span><Icon name="video" /><em>{T.navLive}</em></span>
            <span><Icon name="users" /><em>{T.navVisits}</em></span>
            <span><Icon name="utensils" /><em>{T.navLunch}</em></span>
          </aside>
          <div className="app-main">
            <div className="kpis">
              <div className="kpi"><small>{T.mock1}</small><LivePeople /><span className="delta up">+6%</span></div>
              <div className="kpi"><small>{T.mock2}</small><b className="num">118</b><span className="delta up">+12%</span></div>
              <div className="kpi"><small>{T.mock3}</small><b className="num">7/12</b><span className="delta">58%</span></div>
            </div>
            <div className="chart">
              <div className="chart-head"><b>{T.mockOcc}</b><span className="live"><span className="dot"></span><span>{T.mockLive}</span></span></div>
              <OccupancyChart />
              <div className="hours"><span>9</span><span>11</span><span>13</span><span>15</span><span>17</span><span>19</span></div>
            </div>
          </div>
        </div>
      </div>
      <div className="float f1"><span className="fi warn"><Icon name="utensils" /></span><div><b>{T.toastTitle}</b><small>{T.toastBody}</small></div></div>
      <div className="float f2"><span className="fi bad"><Icon name="alert" /></span><div><b>{T.chipTitle}</b><small>{T.chipBody}</small></div></div>
      <p className="mock-note">{T.mockNote}</p>
    </Reveal>
  );
}
