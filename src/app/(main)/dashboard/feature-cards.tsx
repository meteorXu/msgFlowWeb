"use client";

import Link from "next/link";
import { ArrowRight, Radio, Sunrise, Users } from "lucide-react";

interface FeatureCardsProps {
  subscriptionCount: number;
}

export function FeatureCards({ subscriptionCount }: FeatureCardsProps) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <Link
        href="/brief/today"
        className="glass-panel group relative min-h-36 overflow-hidden rounded-2xl border border-amber-200/50 bg-gradient-to-br from-amber-50/80 via-white/80 to-sky-50/80 p-5 shadow-custom-md transition-all hover:-translate-y-1 hover:shadow-custom-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        style={{ transform: "perspective(1000px) rotateY(-2deg)", transition: "transform 300ms ease" }}
        onMouseEnter={(e) => e.currentTarget.style.transform = "perspective(1000px) rotateY(0deg) translateY(-4px)"}
        onMouseLeave={(e) => e.currentTarget.style.transform = "perspective(1000px) rotateY(-2deg)"}
      >
        <div className="flex h-full flex-col justify-between gap-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-amber-500 text-white shadow-md ring-2 ring-amber-200/50">
              <Sunrise className="h-5 w-5" />
            </div>
            <span className="rounded-full border border-amber-300/50 bg-white/90 px-2.5 py-1 text-xs font-medium text-amber-800 shadow-sm backdrop-blur-sm">
              08:00-09:30
            </span>
          </div>
          <div>
            <div className="mb-2 flex items-center gap-2">
              <span className="h-4 w-4 text-amber-500">✨</span>
              <span className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-700">
                Morning Brief
              </span>
            </div>
            <div className="flex items-end justify-between gap-4">
              <div>
                <h2 className="text-xl font-semibold text-gray-950">盘前早知道</h2>
                <p className="mt-1 text-sm text-gray-600">隔夜策略、题材催化与开盘风险清单</p>
              </div>
              <ArrowRight className="h-5 w-5 shrink-0 text-amber-600 transition-transform group-hover:translate-x-1" />
            </div>
          </div>
        </div>
      </Link>

      <Link
        href="/zhibojian"
        className="glass-panel group relative min-h-36 overflow-hidden rounded-2xl border border-sky-800/50 bg-gradient-to-br from-slate-900/90 via-slate-800/90 to-sky-900/90 p-5 text-white shadow-custom-md transition-all hover:-translate-y-1 hover:shadow-custom-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
      >
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_18%_20%,rgba(56,189,248,0.3),transparent_28%)]" />
        <div className="relative flex h-full flex-col justify-between gap-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-white/15 text-sky-100 ring-1 ring-white/20 backdrop-blur-sm">
              <Radio className="h-5 w-5" />
            </div>
            <span className="rounded-full border border-white/20 bg-white/15 px-2.5 py-1 text-xs font-medium text-sky-100 backdrop-blur-sm">
              Live
            </span>
          </div>
          <div>
            <div className="mb-2 h-1 w-16 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.6)]" />
            <div className="flex items-end justify-between gap-4">
              <div>
                <h2 className="text-xl font-semibold">实时消息流</h2>
                <p className="mt-1 text-sm text-sky-100/80">盯盘信号、异动线索与频道快讯</p>
              </div>
              <ArrowRight className="h-5 w-5 shrink-0 text-sky-200 transition-transform group-hover:translate-x-1" />
            </div>
          </div>
        </div>
      </Link>

      {subscriptionCount > 0 && (
        <Link
          href="/kol-compare"
          className="glass-panel group relative min-h-36 overflow-hidden rounded-2xl border border-purple-200/50 bg-gradient-to-br from-purple-50/80 via-white/80 to-sky-50/80 p-5 shadow-custom-md transition-all hover:-translate-y-1 hover:shadow-custom-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400"
          style={{ transform: "perspective(1000px) rotateY(2deg)", transition: "transform 300ms ease" }}
          onMouseEnter={(e) => e.currentTarget.style.transform = "perspective(1000px) rotateY(0deg) translateY(-4px)"}
          onMouseLeave={(e) => e.currentTarget.style.transform = "perspective(1000px) rotateY(2deg)"}
        >
          <div className="flex h-full flex-col justify-between gap-5">
            <div className="flex items-start justify-between">
              <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-purple-500 text-white shadow-md ring-2 ring-purple-200/50">
                <Users className="h-5 w-5" />
              </div>
              <span className="rounded-full border border-purple-300/50 bg-white/90 px-2.5 py-1 text-xs font-medium text-purple-700 shadow-sm backdrop-blur-sm">
                NEW
              </span>
            </div>
            <div>
              <div className="mb-2 h-1 w-16 rounded-full bg-purple-400" />
              <div className="flex items-end justify-between gap-4">
                <div>
                  <h2 className="text-xl font-semibold text-gray-950">大V观点对比</h2>
                  <p className="mt-1 text-sm text-purple-700/80">一键看懂 {subscriptionCount} 位KOL今日观点碰撞</p>
                </div>
                <ArrowRight className="h-5 w-5 shrink-0 text-purple-600 transition-transform group-hover:translate-x-1" />
              </div>
            </div>
          </div>
        </Link>
      )}
    </div>
  );
}
