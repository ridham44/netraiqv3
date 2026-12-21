"use client";

import { useState } from "react";
import { T } from "@/lib/content";
import { DEMO_VIDEO } from "@/lib/site";
import Icon from "./Icon";

// The YouTube id from any common link form, or "" when no (valid) link is set.
export function youTubeId(url: string): string {
  const m = url.trim().match(/(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/|\/live\/)([\w-]{11})/);
  return m ? m[1] : "";
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

// Click-to-play YouTube player: nothing loads from YouTube until the visitor presses play
// (youtube-nocookie.com, so no tracking cookies before that). With no link set it shows a "coming soon" poster.
export default function DemoVideo({ chapters = false }: { chapters?: boolean }) {
  const id = youTubeId(DEMO_VIDEO);
  const [start, setStart] = useState<number | null>(null);
  const play = (s: number) => id && setStart(s);

  return (
    <div className={`demo${chapters ? " with-chapters" : ""}`}>
      <div className="player">
        {id && start !== null ? (
          <iframe
            key={start}
            src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&modestbranding=1&start=${start}`}
            title={T.videoTitle}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        ) : (
          <button type="button" className="poster" onClick={() => play(0)} disabled={!id} aria-label={id ? T.videoPlay : T.videoSoon}>
            {id ? (
              <>
                {/* the YouTube thumbnail (maxres when the video has one, else the smaller one) */}
                <img src={`https://i.ytimg.com/vi/${id}/maxresdefault.jpg`} alt="" loading="lazy"
                  onLoad={(e) => { if (e.currentTarget.naturalWidth < 200) e.currentTarget.src = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`; }} />
                <span className="poster-play"><span className="play"><Icon name="play" /></span><small>2:39</small></span>
              </>
            ) : (
              <>
                <span className="poster-bg" aria-hidden="true"></span>
                <span className="poster-in">
                  <img className="poster-logo" src="/assets/hana-platform-white.png" alt="HANA Platform" width={1500} height={137} />
                  <b>NetraIQ</b>
                  <em>Visual Intelligence</em>
                  <span className="play"><Icon name="play" /></span>
                  <small>{T.videoSoon}</small>
                </span>
              </>
            )}
          </button>
        )}
      </div>
      {chapters && (
        <ol className="chapters" aria-label={T.chaptersLabel}>
          {T.chapters.map(([s, label]) => (
            <li key={s}>
              <button type="button" onClick={() => play(s)} disabled={!id} aria-current={start === s || undefined}>
                <span className="t num">{mmss(s)}</span><span>{label}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
