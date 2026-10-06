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

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <AnimeAvatar
            seed={avatarSeed}
            genderSeed={avatarGenderSeed}
            lookupKeys={[user.id, user.email, user.name]}
            avatarPath={user.avatarPath}
            size="lg"
            className="rounded-xl"
          />
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">首页</h1>
            <p className="text-sm text-gray-500">{displayName}</p>
          </div>
        </div>
        <Badge variant="secondary" className="px-4 py-2 text-sm font-normal">
          {user.points} 积分
        </Badge>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <DashboardWidgets />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Link
          href="/brief/today"
          className="group relative min-h-36 overflow-hidden rounded-lg border border-amber-200 bg-[linear-gradient(135deg,#fff8e6_0%,#fff_58%,#f7fbff_100%)] p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-amber-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          style={{ transform: "perspective(1000px) rotateY(-2deg)", transition: "transform 300ms ease" }}
          onMouseEnter={(e) => e.currentTarget.style.transform = "perspective(1000px) rotateY(0deg)"}
          onMouseLeave={(e) => e.currentTarget.style.transform = "perspective(1000px) rotateY(-2deg)"}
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

        <Link
          href="/zhibojian"
          className="group relative min-h-36 overflow-hidden rounded-lg border border-sky-800 bg-[radial-gradient(circle_at_18%_20%,rgba(56,189,248,0.26),transparent_28%),linear-gradient(135deg,#082f49_0%,#0f172a_74%)] p-5 text-white shadow-sm transition-all hover:-translate-y-0.5 hover:border-sky-500 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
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

        {/* KOL观点对比入口 - 放在grid中，与其他卡片对齐 */}
        {user.subscriptions.length > 0 && (
          <Link
            href="/kol-compare"
            className="group relative min-h-36 overflow-hidden rounded-lg border border-purple-200 bg-[linear-gradient(135deg,#faf5ff_0%,#fff_58%,#f0f9ff_100%)] p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-purple-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400"
            style={{ transform: "perspective(1000px) rotateY(2deg)", transition: "transform 300ms ease" }}
            onMouseEnter={(e) => e.currentTarget.style.transform = "perspective(1000px) rotateY(0deg)"}
            onMouseLeave={(e) => e.currentTarget.style.transform = "perspective(1000px) rotateY(2deg)"}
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
        <Card className="p-6">
          <div className="flex items-center justify-between mb-5">
            <h2 className="text-lg font-semibold text-gray-900">我的策略信源</h2>
            <Link href="/zhibojian" className="text-sm text-sky-600 hover:text-sky-700">
              查看全部
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {user.subscriptions.map((sub) => (
              <Link
                key={sub.channel.id}
                href={`/zhibojian?channelId=${sub.channel.id}`}
                className="flex items-center gap-3 p-3 rounded-lg border border-gray-200 hover:border-gray-300 hover:bg-gray-50 transition-colors"
              >
                <div className="w-10 h-10 bg-gray-100 rounded-lg flex items-center justify-center text-lg flex-shrink-0">
                  {sub.channel.icon || "📰"}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-gray-900 truncate">{sub.channel.name}</p>
                  <p className="text-xs text-gray-500 truncate">
                    {sub.channel.description || "暂无描述"}
                  </p>
                </div>
                <ChevronRight className="w-4 h-4 text-gray-400" />
              </Link>
            ))}
          </div>
        </Card>
      )}

      <RecentMessages />
    </div>
  );
}
