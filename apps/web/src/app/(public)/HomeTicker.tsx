"use client";

import Link from "next/link";
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";

export type HomeTickerItem = { key: string; date: string; label: string; href?: string };

/** 近期日程快訊列：可暫停（WCAG 2.2.2），滑過、聚焦或離開畫面時停住。 */
export default function HomeTicker({ items }: { items: HomeTickerItem[] }) {
  const [paused, setPaused] = useState(false);
  const [offscreen, setOffscreen] = useState(false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setOffscreen(!entry.isIntersecting));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  if (items.length === 0) return null;
  // 項目少時重複鋪滿一整條；只有第一輪可被讀屏與 Tab 取得，其餘都是裝飾。
  const rounds = Math.ceil(10 / items.length);
  const row = (half: number) => Array.from({ length: rounds }, (_, round) => items.map((item) => {
    const copy = half > 0 || round > 0;
    return (
      <li key={`${round}-${item.key}`} aria-hidden={copy || undefined}>
        <time>{item.date}</time>
        {item.href
          ? <Link href={item.href} tabIndex={copy ? -1 : undefined}>{item.label}</Link>
          : <span>{item.label}</span>}
      </li>
    );
  })).flat();

  return (
    <section
      ref={ref}
      className="campus-ticker"
      aria-label="近期日程"
      data-paused={paused || offscreen || undefined}
      style={{ "--ticker-duration": `${rounds * items.length * 5}s` } as CSSProperties}
    >
      <div className="campus-ticker-window">
        <div className="campus-ticker-track">
          <ul>{row(0)}</ul>
          <ul aria-hidden="true">{row(1)}</ul>
        </div>
      </div>
      <button type="button" onClick={() => setPaused(!paused)} aria-pressed={paused}
        aria-label={paused ? "繼續播放跑馬燈" : "暫停跑馬燈"}>
        {paused ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />}
      </button>
    </section>
  );
}
