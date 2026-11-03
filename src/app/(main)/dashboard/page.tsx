import { prisma } from "@/lib/db";
import { getCurrentMainUser } from "@/lib/current-user";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { AnimeAvatar } from "@/components/anime-avatar";
import DashboardWidgets from "./widgets";
import RecentMessages from "./recent-messages";
import HeroBanner from "./hero-banner";
import { FeatureCards } from "./feature-cards";
import { excludeNewsWhere } from "@/lib/channel-category";

export const dynamic = "force-dynamic";

/** 「我的策略信源」最多直接列出这么多个,其余走「查看全部」 */
const SHOWN_SOURCE_LIMIT = 30;

export default async function DashboardPage() {
  const { user } = await getCurrentMainUser();
  const displayName = user.name ? `@${user.name}` : `用户 ${user.id.slice(-6)}`;
  const avatarSeed = user.id;
  const avatarGenderSeed = user.name || user.email || user.id;
  const activeChannelCount = user.subscriptions.length === 0
    ? await prisma.channel.count({ where: { isActive: true, isListed: true, ...excludeNewsWhere } })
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

      {/* 功能卡片 - 客户端组件（支持鼠标跟随 3D 旋转） */}
      <FeatureCards subscriptionCount={user.subscriptions.length} />

      {user.subscriptions.length > 0 && (
        <Card className="p-6">
          <div className="flex items-center justify-between mb-5">
            <h2 className="text-lg font-semibold text-gray-900">
              我的策略信源
              {user.subscriptions.length > SHOWN_SOURCE_LIMIT && (
                <span className="ml-2 text-sm font-normal text-gray-500">
                  显示前 {SHOWN_SOURCE_LIMIT} / 共 {user.subscriptions.length} 个
                </span>
              )}
            </h2>
            <Link href="/zhibojian" className="text-sm text-sky-600 hover:text-sky-700">
              查看全部
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {user.subscriptions.slice(0, SHOWN_SOURCE_LIMIT).map((sub) => (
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
