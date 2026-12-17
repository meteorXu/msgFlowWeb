"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Radio, Sparkles, Sunrise, Users } from "lucide-react";

interface FeatureCardsProps {
  subscriptionCount: number;
}

export function FeatureCards({ subscriptionCount }: FeatureCardsProps) {
  // 每张卡片的 3D 旋转状态
  const [rotation1, setRotation1] = useState({ x: 0, y: -2 });
  const [rotation2, setRotation2] = useState({ x: 0, y: 2 });
  const [rotation3, setRotation3] = useState({ x: 0, y: -2 });

  const handleMouseMove = (
    e: React.MouseEvent<HTMLAnchorElement>,
    setRotation: (r: { x: number; y: number }) => void
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientY - rect.top) / rect.height - 0.5; // -0.5 到 0.5
    const y = (e.clientX - rect.left) / rect.width - 0.5;

    // 放大到 -10° ~ 10° 范围
    setRotation({ x: x * -20, y: y * 20 });
  };

  const handleMouseLeave = (
    setRotation: (r: { x: number; y: number }) => void,
    defaultY: number
  ) => {
    setRotation({ x: 0, y: defaultY });
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {/* 盘前早知道 - 鼠标跟随 3D 旋转 */}
      <Link
        href="/brief/today"
        onMouseMove={(e) => handleMouseMove(e, setRotation1)}
        onMouseLeave={() => handleMouseLeave(setRotation1, -2)}
        style={{
          transform: `perspective(1000px) rotateX(${rotation1.x}deg) rotateY(${rotation1.y}deg)`,
          transition: "transform 0.1s ease-out",
        }}
        className="group relative min-h-36 overflow-hidden rounded-lg border border-amber-200 bg-[linear-gradient(135deg,#fff8e6_0%,#fff_58%,#f7fbff_100%)] p-5 shadow-sm hover:border-amber-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 dark:bg-[linear-gradient(135deg,rgba(120,53,15,0.24)_0%,rgba(23,23,23,0.96)_58%,rgba(12,74,110,0.18)_100%)]"
      >
        <div className="flex h-full flex-col justify-between gap-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex h-11 w-11 items-center justify-center rounded-md bg-amber-500 text-white shadow-sm">
              <Sunrise className="h-5 w-5" />
            </div>
            <span className="rounded-full border border-amber-200 bg-white/80 px-2.5 py-1 text-xs font-medium text-amber-800">
              08:00-09:30
            </span>
          </div>
          <div>
            <div className="mb-2 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-500" />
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

      {/* 实时消息流 - 鼠标跟随 3D 旋转 */}
      <Link
        href="/zhibojian"
        onMouseMove={(e) => handleMouseMove(e, setRotation2)}
        onMouseLeave={() => handleMouseLeave(setRotation2, 2)}
        style={{
          transform: `perspective(1000px) rotateX(${rotation2.x}deg) rotateY(${rotation2.y}deg)`,
          transition: "transform 0.1s ease-out",
        }}
        className="group relative min-h-36 overflow-hidden rounded-lg border border-sky-800 bg-[radial-gradient(circle_at_18%_20%,rgba(56,189,248,0.26),transparent_28%),linear-gradient(135deg,#082f49_0%,#0f172a_74%)] p-5 text-white shadow-sm hover:border-sky-500 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
      >
        <div className="flex h-full flex-col justify-between gap-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex h-11 w-11 items-center justify-center rounded-md bg-white/10 text-sky-100 ring-1 ring-white/15">
              <Radio className="h-5 w-5" />
            </div>
            <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-xs font-medium text-sky-100">
              Live
            </span>
          </div>
          <div>
            <div className="mb-2 h-1 w-16 rounded-full bg-sky-300" />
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

      {/* KOL观点对比 - 鼠标跟随 3D 旋转（条件渲染） */}
      {subscriptionCount > 0 && (
        <Link
          href="/kol-compare"
          onMouseMove={(e) => handleMouseMove(e, setRotation3)}
          onMouseLeave={() => handleMouseLeave(setRotation3, -2)}
          style={{
            transform: `perspective(1000px) rotateX(${rotation3.x}deg) rotateY(${rotation3.y}deg)`,
            transition: "transform 0.1s ease-out",
          }}
          className="group relative min-h-36 overflow-hidden rounded-lg border border-purple-200 bg-[linear-gradient(135deg,#faf5ff_0%,#fff_58%,#f0f9ff_100%)] p-5 shadow-sm hover:border-purple-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400 dark:bg-[linear-gradient(135deg,rgba(88,28,135,0.22)_0%,rgba(23,23,23,0.96)_58%,rgba(12,74,110,0.18)_100%)]"
        >
          <div className="flex h-full flex-col justify-between gap-5">
            <div className="flex items-start justify-between">
              <div className="flex h-11 w-11 items-center justify-center rounded-md bg-white/70 text-purple-600">
                <Users className="h-5 w-5" />
              </div>
              <span className="rounded-full border border-purple-200 bg-white px-2.5 py-1 text-xs font-medium text-purple-700">
                NEW
              </span>
            </div>
            <div>
              <div className="mb-2 h-1 w-16 rounded-full bg-purple-300" />
              <div className="flex items-end justify-between gap-4">
                <div>
                  <h2 className="text-xl font-semibold">大V观点对比</h2>
                  <p className="mt-1 text-sm text-purple-700/80">
                    一键看懂 {subscriptionCount} 位KOL今日观点碰撞
                  </p>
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

