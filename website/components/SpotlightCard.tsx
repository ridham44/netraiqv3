"use client";

import type { PointerEvent, ReactNode } from "react";

// Feature card whose hover glow follows the pointer (CSS reads --mx / --my).
export default function SpotlightCard({ children }: { children: ReactNode }) {
  const onMove = (e: PointerEvent<HTMLElement>) => {
    const c = e.currentTarget;
    const r = c.getBoundingClientRect();
    c.style.setProperty("--mx", `${e.clientX - r.left}px`);
    c.style.setProperty("--my", `${e.clientY - r.top}px`);
  };
  return <article className="feat" onPointerMove={onMove}>{children}</article>;
}
