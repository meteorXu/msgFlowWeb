"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Radio, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trackAction } from "@/lib/track";

const ATTRIBUTES = [
  { label: "盘前策略", mark: "Pre" },
  { label: "盘中异动", mark: "Live" },
  { label: "复盘验证", mark: "Post" },
];

const DISMISS_KEY = "whale:hero-dismissed";

export default function HeroBanner({ channelCount }: { channelCount: number }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined" && localStorage.getItem(DISMISS_KEY) === "1") {
      setVisible(false);
    } else {
      setVisible(true);
    }
  }, []);

  function dismiss() {
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {}
    setVisible(false);
    trackAction("dismiss_hero_banner");
  }

  if (!visible) return null;

  return (
    <section
      className="relative overflow-hidden rounded-2xl border border-sky-900/15 bg-gradient-to-br from-sky-50 via-white to-indigo-50/60 shadow-sm"
      aria-label="Welcome to Whale"
    >
      <div
        className="pointer-events-none absolute inset-0 -z-0 opacity-[0.05]"
        style={{
          backgroundImage:
            "linear-gradient(to right, #0c4a6e 1px, transparent 1px), linear-gradient(to bottom, #0c4a6e 1px, transparent 1px)",
          backgroundSize: "32px 32px",
          maskImage: "radial-gradient(ellipse at top right, black 30%, transparent 75%)",
          WebkitMaskImage: "radial-gradient(ellipse at top right, black 30%, transparent 75%)",
        }}
      />

      <button
        onClick={dismiss}
        className="absolute right-3 top-3 z-10 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
        aria-label="关闭欢迎横幅"
        title="不再显示"
      >
        <X className="h-4 w-4" />
      </button>

      <div className="relative z-10 px-6 py-8 sm:px-10 sm:py-10">
        <p className="mb-3 font-mono text-[10px] uppercase tracking-[0.25em] text-slate-500 animate-in fade-in slide-in-from-top-1 duration-500 fill-mode-backwards">
          Market Intelligence Desk
        </p>

        <div className="mb-1.5 flex flex-wrap items-baseline gap-3">
          <h1 className="text-4xl font-black leading-[0.95] tracking-tight text-slate-900 animate-in fade-in slide-in-from-left-3 duration-500 fill-mode-backwards [font-family:var(--font-serif-cn)] sm:text-5xl">
            海鲸
          </h1>
          <span className="font-display text-lg font-light italic tracking-wide text-slate-400 animate-in fade-in slide-in-from-left-3 duration-500 fill-mode-backwards sm:text-xl" style={{ animationDelay: "80ms" }}>
            Whale
          </span>
        </div>

        <p className="mb-5 text-sm text-slate-600 animate-in fade-in slide-in-from-left-3 duration-500 fill-mode-backwards sm:text-base" style={{ animationDelay: "160ms" }}>
          你的盘前策略、盘中异动与复盘验证工作台
        </p>

        <div className="mb-5 flex flex-wrap gap-2">
          {ATTRIBUTES.map((attr, i) => (
            <span
              key={attr.label}
              className="inline-flex items-center gap-2 rounded-full border border-sky-200/80 bg-white/90 px-3 py-1.5 text-sm font-medium text-sky-900 shadow-[0_1px_2px_rgba(12,74,110,0.04)] backdrop-blur transition-all hover:border-sky-400 hover:shadow-md animate-in fade-in slide-in-from-bottom-2 duration-500 fill-mode-backwards"
              style={{ animationDelay: `${260 + i * 110}ms` }}
            >
              <span className="rounded-full bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] uppercase text-amber-700">
                {attr.mark}
              </span>
              <span className="[font-family:var(--font-serif-cn)]">{attr.label}</span>
            </span>
          ))}
        </div>

        <p className="mb-6 max-w-2xl text-sm leading-relaxed text-slate-600 animate-in fade-in slide-in-from-bottom-2 duration-500 fill-mode-backwards sm:text-[15px]" style={{ animationDelay: "600ms" }}>
          已接入 {channelCount} 个高信号频道，覆盖卖方策略、私募观点、大V复盘、市场温度和主题催化，帮你减少盲刷信息流的时间。
        </p>

        <div className="flex flex-wrap gap-3 animate-in fade-in slide-in-from-bottom-3 duration-500 fill-mode-backwards" style={{ animationDelay: "740ms" }}>
          <Link href="/channels" onClick={() => trackAction("hero_cta_explore_channels")}>
            <Button className="h-11 gap-2 rounded-lg bg-sky-900 px-5 text-sm font-medium text-white shadow-sm hover:bg-sky-800">
              选择策略信源
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <Link href="/zhibojian" onClick={() => trackAction("hero_cta_visit_zhibojian")}>
            <Button
              variant="outline"
              className="h-11 gap-2 rounded-lg border-slate-300 px-5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Radio className="h-4 w-4 text-sky-600" />
              进入实时情报流
            </Button>
          </Link>
          <Link href="/brief/today" onClick={() => trackAction("hero_cta_visit_brief")}>
            <Button
              variant="outline"
              className="h-11 gap-2 rounded-lg border-amber-300 px-5 text-sm font-medium text-amber-800 hover:bg-amber-50"
            >
              <Sparkles className="h-4 w-4 text-amber-500" />
              看盘前早知道
            </Button>
          </Link>
        </div>
      </div>
    </section>
  );
}
