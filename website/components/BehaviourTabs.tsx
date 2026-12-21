"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { T } from "@/lib/content";
import Icon from "./Icon";
import Reveal from "./Reveal";

// illustrative mini-charts for the insight card (one per question)
const MINI = [
  [3, 6, 9, 10, 8, 5, 7, 9, 6, 3],
  [9, 2, 7, 3, 8, 1, 6, 9, 2, 4],
  [1, 2, 3, 9, 10, 4, 2, 1, 1, 1],
  [7, 6, 4, 3, 5, 6, 4, 3, 5, 7],
  [1, 1, 3, 1, 1, 6, 1, 1, 2, 1],
  [4, 5, 6, 6, 7, 7, 8, 8, 9, 10],
];

// Question tabs (vertical tablist) with the answer panel.
export default function BehaviourTabs() {
  const [q, setQ] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const panel = useRef<HTMLDivElement>(null);
  const focusNext = useRef(false);

  const [, ico, title, points, side, note] = T.questions[q];
  const bars = MINI[q];
  const max = Math.max(...bars);

  useEffect(() => {
    // replay the panel's entrance animation on every change
    const el = panel.current;
    if (el) {
      el.style.animation = "none";
      void el.offsetWidth;
      el.style.animation = "";
    }
    if (focusNext.current) {
      focusNext.current = false;
      tabs.current[q]?.focus();
    }
  }, [q]);

  const onKeyDown = (e: KeyboardEvent) => {
    const d = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[e.key];
    if (!d) return;
    e.preventDefault();
    focusNext.current = true;
    setQ((cur) => (cur + d + T.questions.length) % T.questions.length);
  };

  return (
    <Reveal className="beh">
      <div className="beh-list" id="qtabs" role="tablist" aria-orientation="vertical" onKeyDown={onKeyDown}>
        {T.questions.map(([label, icon], i) => (
          <button
            key={label}
            ref={(el) => { tabs.current[i] = el; }}
            type="button"
            className="qtab"
            role="tab"
            aria-selected={i === q}
            tabIndex={i === q ? 0 : -1}
            onClick={() => setQ(i)}
          >
            <span className="ic"><Icon name={icon} /></span><span>{label}</span>
          </button>
        ))}
      </div>
      <div className="beh-panel" id="qpanel" role="tabpanel" aria-live="polite" ref={panel}>
        <div>
          <h3>{title}</h3>
          <ul className="checks">
            {points.map((p) => <li key={p}><Icon name="check" /><span>{p}</span></li>)}
          </ul>
        </div>
        <div className="insight">
          <span className="ic"><Icon name={ico} /></span>
          <div className="minibars">
            {bars.map((v, i) => <i key={i} className={v === max ? "hi" : ""} style={{ height: `${(v / max) * 100}%` }}></i>)}
          </div>
          <div><small>{T.insightLabel}</small><b>{side}</b><p>{note}</p></div>
        </div>
      </div>
    </Reveal>
  );
}
