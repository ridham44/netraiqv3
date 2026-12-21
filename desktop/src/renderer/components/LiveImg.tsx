// A live picture (MJPEG / still) that tries again by itself when the camera AI is still starting or briefly gone.
import { useEffect, useState } from "react";

export default function LiveImg({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const [n, setN] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setN(0); setFailed(false); }, [src]);
  useEffect(() => {
    if (!failed) return;
    const t = setTimeout(() => { setFailed(false); setN((x) => x + 1); }, 3000);
    return () => clearTimeout(t);
  }, [failed]);
  if (failed) return <div className={`${className ?? ""} grid place-items-center text-xs text-white/60`}>…</div>;
  return <img key={n} src={n ? `${src}${src.includes("?") ? "&" : "?"}r=${n}` : src} alt={alt} className={className} onError={() => setFailed(true)} />;
}
