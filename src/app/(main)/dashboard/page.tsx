import { prisma } from "@/lib/db";
import { getCurrentMainUser } from "@/lib/current-user";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import { ArrowRight, ChevronRight, Radio, Sparkles, Sunrise, Users } from "lucide-react";
import { AnimeAvatar } from "@/components/anime-avatar";
import DashboardWidgets from "./widgets";
import RecentMessages from "./recent-messages";
import HeroBanner from "./hero-banner";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const { user } = await getCurrentMainUser();
  const displayName = user.name ? `@${user.name}` : `用户 ${user.id.slice(-6)}`;
  const avatarSeed = user.id;
  const avatarGenderSeed = user.name || user.email || user.id;
  const activeChannelCount = user.subscriptions.length === 0
    ? await prisma.channel.count({ where: { isActive: true, isListed: true } })
    : 0;

  return (
    <div className="w-full space-y-8">
      {/* Onboarding hero: only for new users (0 subscriptions). */}
      {user.subscriptions.length === 0 && (
        <HeroBanner channelCount={activeChannelCount} />
      )}

      <div className="glass-panel flex items-center justify-between rounded-2xl p-6 shadow-custom-md">
        <div className="flex items-center gap-4">
          <AnimeAvatar
            seed={avatarSeed}
            genderSeed={avatarGenderSeed}
            lookupKeys={[user.id, user.email, user.name]}
            avatarPath={user.avatarPath}
            size="lg"
            className="rounded-xl ring-2 ring-white/20"
          />
          <div>
            <h1 className="text-display-sm text-gray-950 dark:text-white">首页</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">{displayName}</p>
          </div>
        </div>
        <Badge variant="secondary" className="px-4 py-2 text-sm font-medium shadow-sm">
          {user.points} 积分
        </Badge>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <DashboardWidgets />
      </div>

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

        {/* KOL观点对比入口 - 放在grid中，与其他卡片对齐 */}
        {user.subscriptions.length > 0 && (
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
                    <p className="mt-1 text-sm text-purple-700/80">一键看懂 {user.subscriptions.length} 位KOL今日观点碰撞</p>
                  </div>
                  <ArrowRight className="h-5 w-5 shrink-0 text-purple-600 transition-transform group-hover:translate-x-1" />
                </div>
              </div>
            </div>
          </Link>
        )}
      </div>

      {user.subscriptions.length > 0 && (
        <div className="glass-panel rounded-2xl p-6 shadow-custom-md">
          <div className="flex items-center justify-between mb-5">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">我的策略信源</h2>
            <Link href="/zhibojian" className="text-sm text-sky-600 hover:text-sky-700 dark:text-sky-400 dark:hover:text-sky-300">
              查看全部
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {user.subscriptions.map((sub) => (
              <Link
                key={sub.channel.id}
                href={`/zhibojian?channelId=${sub.channel.id}`}
                className="flex items-center gap-3 p-3 rounded-xl border border-gray-200/50 bg-white/50 hover:border-sky-300 hover:bg-sky-50/50 transition-all hover:shadow-sm backdrop-blur-sm dark:border-white/10 dark:bg-white/5 dark:hover:border-sky-500/50 dark:hover:bg-sky-900/20"
              >
                <div className="w-10 h-10 bg-gray-100 dark:bg-white/10 rounded-lg flex items-center justify-center text-lg flex-shrink-0">
                  {sub.channel.icon || "📰"}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-gray-900 dark:text-white truncate">{sub.channel.name}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                    {sub.channel.description || "暂无描述"}
                  </p>
                </div>
                <ChevronRight className="w-4 h-4 text-gray-400 dark:text-gray-500" />
              </Link>
            ))}
          </div>
        </div>
      )}

      <RecentMessages />
    </div>
  );
}
