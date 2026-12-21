"use client";

import { useEffect, useState } from "react";
import { T, type IconName } from "@/lib/content";
import Icon from "./Icon";
import Reveal from "./Reveal";

const ALERT_ICONS: IconName[] = ["alert", "userx", "flame", "ban"];

// The "Alerts that matter" section: alert-type buttons (left) and the phone notification they produce (right).
export default function AlertsPreview() {
  const [a, setA] = useState(0);
  const [time, setTime] = useState("");
  const [name, what, action] = T.alerts[a];

  useEffect(() => {
    const now = new Date();
    setTime(`${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}`);
  }, [a]);

  return (
    <section id="alerts" className="sec tint">
      <div className="wrap alerts-in">
        <Reveal className="head">
          <p className="eyebrow">{T.alertEyebrow}</p>
          <h2>{T.alertTitle}</h2>
          <p className="sub">{T.alertSub}</p>
          <div className="alert-list" id="alertList">
            {T.alerts.map(([n], i) => (
              <button key={n} type="button" aria-pressed={i === a} onClick={() => setA(i)}>
                <span className="fi"><Icon name={ALERT_ICONS[i]} /></span>{n}
              </button>
            ))}
          </div>
        </Reveal>
        <Reveal className="phone" aria-live="polite">
          <div className="phone-in" id="alertCard">
            <div className="ph-time num">{time}</div>
            <div className="notif">
              <div className="notif-head"><img src="/assets/netraiq-mark-256.png" alt="" /><span>HANA NetraIQ Lite</span><span>now</span></div>
              <b>{name}</b><p>{what}</p><div className="shot">{T.snapshot}</div><p>{action}</p>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
