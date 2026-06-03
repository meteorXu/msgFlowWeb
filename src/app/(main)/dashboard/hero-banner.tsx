"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { X, ArrowRight, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trackAction } from "@/lib/track";

const ATTRIBUTES = [
  { label: "全市场最快", icon: "⚡" },
  { label: "最全面", icon: "◉" },
  { label: "最专业", icon: "★" },
];

const DISMISS_KEY = "whale:hero-dismissed";

export default function HeroBanner({ channelCount }: { channelCount: number }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    // Server already gated by subscriptions.length===0. Client only
    // needs to honor a user-initiated dismissal (close X).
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
      aria-label="Welcome to 海鲸"
    >
      {/* Decorative grid in the background */}
      <div
        className="absolute inset-0 -z-0 opacity-[0.05] pointer-events-none"
        style={{
          backgroundImage:
            "linear-gradient(to right, #0c4a6e 1px, transparent 1px), linear-gradient(to bottom, #0c4a6e 1px, transparent 1px)",
          backgroundSize: "32px 32px",
          maskImage:
            "radial-gradient(ellipse at top right, black 30%, transparent 75%)",
          WebkitMaskImage:
            "radial-gradient(ellipse at top right, black 30%, transparent 75%)",
        }}
      />

      {/* Close */}
      <button
        onClick={dismiss}
        className="absolute top-3 right-3 z-10 p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
        aria-label="关闭欢迎横幅"
        title="不再显示"
      >
        <X className="w-4 h-4" />
      </button>

      <div className="relative z-10 px-6 sm:px-10 py-8 sm:py-10">
        {/* Dateline */}
        <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-slate-500 mb-3 animate-in fade-in slide-in-from-top-1 duration-500 fill-mode-backwards">
          Issue&nbsp;No.001 · Welcome
        </p>

        {/* Headline */}
        <div className="flex items-baseline gap-3 mb-1.5 flex-wrap">
          <h1 className="text-4xl sm:text-5xl font-black text-slate-900 leading-[0.95] tracking-tight animate-in fade-in slide-in-from-left-3 duration-500 fill-mode-backwards [font-family:var(--font-serif-cn)]">
            海鲸
          </h1>
          <span className="text-lg sm:text-xl text-slate-400 font-light italic tracking-wide animate-in fade-in slide-in-from-left-3 duration-500 fill-mode-backwards [font-family:var(--font-display)]" style={{ animationDelay: "80ms" }}>
            Whale
          </span>
        </div>

        <p className="text-sm sm:text-base text-slate-600 mb-5 animate-in fade-in slide-in-from-left-3 duration-500 fill-mode-backwards" style={{ animationDelay: "160ms" }}>
          与顶级私募同频 ·{" "}
          <span className="text-slate-900 font-medium">你的辅助决策信息中枢</span>
        </p>

        {/* 3 attribute pills with stagger */}
        <div className="flex flex-wrap gap-2 mb-5">
          {ATTRIBUTES.map((attr, i) => (
            <span
              key={attr.label}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/90 backdrop-blur border border-sky-200/80 text-sky-900 text-sm font-medium shadow-[0_1px_2px_rgba(12,74,110,0.04)] animate-in fade-in slide-in-from-bottom-2 duration-500 fill-mode-backwards hover:border-sky-400 hover:shadow-md transition-all"
              style={{ animationDelay: `${260 + i * 110}ms` }}
            >
              <span className="text-amber-500 text-base leading-none">{attr.icon}</span>
              <span className="[font-family:var(--font-serif-cn)]">{attr.label}</span>
            </span>
          ))}
        </div>

        {/* Description */}
        <p className="text-sm sm:text-[15px] text-slate-600 leading-relaxed mb-6 max-w-2xl animate-in fade-in slide-in-from-bottom-2 duration-500 fill-mode-backwards" style={{ animationDelay: "600ms" }}>
          你想要的辅助决策信息，
          <span className="text-slate-900 font-semibold">都在这里</span>
          。{channelCount} 个频道实时同步，覆盖券商策略、大V观点、市场温度，让你不漏掉任何关键信号。
        </p>

        {/* CTAs */}
        <div className="flex flex-wrap gap-3 animate-in fade-in slide-in-from-bottom-3 duration-500 fill-mode-backwards" style={{ animationDelay: "740ms" }}>
          <Link
            href="/channels"
            onClick={() => trackAction("hero_cta_explore_channels")}
          >
            <Button className="h-11 px-5 text-sm font-medium gap-2 bg-sky-900 hover:bg-sky-800 text-white rounded-lg shadow-sm">
              选择你关心的频道
              <ArrowRight className="w-4 h-4" />
            </Button>
          </Link>
          <Link
            href="/zhibojian"
            onClick={() => trackAction("hero_cta_visit_zhibojian")}
          >
            <Button
              variant="outline"
              className="h-11 px-5 text-sm font-medium gap-2 border-slate-300 text-slate-700 hover:bg-slate-50 rounded-lg"
            >
              <Sparkles className="w-4 h-4 text-amber-500" />
              先看直播间
            </Button>
          </Link>
        </div>
      </div>
    </section>
  );
}
