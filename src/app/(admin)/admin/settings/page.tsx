"use client";

import { useEffect, useState } from "react";
import { Settings } from "lucide-react";

const TODAY = new Date();
const ISSUE_DATE = TODAY.toLocaleDateString("zh-CN", {
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "long",
});

export default function AdminSettingsPage() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const clockTime = now.toLocaleTimeString("zh-CN", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  return (
    <div className="w-full bg-paper text-ink">
      <header className="border-b-2 border-ink pb-4 mb-6">
        <div className="flex items-baseline gap-2 mb-2">
          <span className="font-display italic text-ft-red text-lg font-black leading-none">§</span>
          <h1 className="font-serif-cn text-3xl md:text-4xl font-black tracking-tight leading-none">
            系统设置
          </h1>
        </div>
        <p className="font-serif-cn text-sm text-ink-mute mt-2">系统参数</p>
      </header>

      <section className="mb-10 grid grid-cols-1 md:grid-cols-3 border-y border-ink divide-y md:divide-y-0 md:divide-x divide-ink">
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">
            System · Edition
          </p>
          <p className="font-display text-3xl md:text-4xl font-black leading-none">
            海鲸 · Whale <span className="text-ink-mute">v0.1</span>
          </p>
          <p className="font-serif-cn text-xs text-ink-mute mt-2">飞书频道订阅平台</p>
        </div>
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">
            Server · Date
          </p>
          <p className="font-mono text-2xl md:text-3xl font-bold leading-none tabular-nums">{clockTime}</p>
          <p className="font-serif-cn text-xs text-ink-mute mt-2">{ISSUE_DATE}</p>
        </div>
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">
            Mode · 同步策略
          </p>
          <p className="font-display text-3xl md:text-4xl font-black leading-none text-ink-mute">
            Auto
          </p>
          <p className="font-serif-cn text-xs text-ink-mute mt-2">由飞书 Webhook 驱动</p>
        </div>
      </section>

      <div className="flex items-baseline justify-between mb-4">
        <h2 className="font-serif-cn text-2xl md:text-3xl font-bold">
          可配置项 · Settings
        </h2>
      </div>

      <div className="border border-ink py-16 text-center">
        <p className="font-display italic text-3xl text-ink-mute mb-2">No Settings Yet</p>
        <p className="font-serif-cn text-sm text-ink-mute">
          当前无需配置的参数项
        </p>
      </div>

      <footer className="mt-12 pt-4 border-t border-ink flex items-baseline justify-between">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
          © 编辑部 · Settings
        </p>
        <p className="font-display italic text-xs text-ink-mute">
          Defaults are a feature.
        </p>
      </footer>
    </div>
  );
}
