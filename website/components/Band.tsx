import { T } from "@/lib/content";

export default function Band() {
  return (
    <section className="band">
      <div className="wrap band-in">
        <span className="band-label">{T.worksWith}</span>
        <div className="band-logos"><b>Dahua</b><b>CP Plus</b><b>Hikvision</b><b>{T.anyRtsp}</b><b>{T.webcams}</b></div>
      </div>
    </section>
  );
}
