"use client";

import { useEffect, useState } from "react";

// "People in office now" in the hero preview: starts at 42 and wiggles every 3 s (illustrative), unless motion is reduced.
export default function LivePeople() {
  const [n, setN] = useState(42);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setN(39 + Math.round(Math.random() * 6)), 3000);
    return () => clearInterval(id);
  }, []);
  return <b className="num" id="m-people">{n}</b>;
}
