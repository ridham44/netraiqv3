"use client";

import { useEffect, useRef, useState, type ElementType, type HTMLAttributes } from "react";

// Fades an element in when it first scrolls into view (the CSS for .reveal / .in is in globals.css).
export default function Reveal({ as: Tag = "div", className = "", children, ...rest }: { as?: ElementType } & HTMLAttributes<HTMLElement>) {
  const ref = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.12 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <Tag {...rest} ref={ref} className={`${className} reveal${shown ? " in" : ""}`}>
      {children}
    </Tag>
  );
}
