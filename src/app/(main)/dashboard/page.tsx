import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { redirect } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { MessageSquare, Sparkles, ArrowRight, User } from "lucide-react";
import { ChevronRight } from "lucide-react";
import DashboardWidgets from "./widgets";
import RecentMessages from "./recent-messages";
import HeroBanner from "./hero-banner";
import TodayHighlights from "./today-highlights";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  // Server side: only the small, user-specific reads.
  // Heavy reads (recent messages, stock temp, wordcloud) are now
  // client-side via SWR so the server can return the shell immediately.
  const [user, activeChannelCount] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: {
        id: true,
        email: true,
        points: true,
        subscriptions: {
          select: {
            channelId: true,
            channel: {
              select: {
                id: true,
                name: true,
                description: true,
                icon: true,
              },
            },
          },
        },
      },
    }),
    prisma.channel.count({ where: { isActive: true } }),
  ]);

  if (!user) redirect("/login");

  return (
    <div className="w-full space-y-8">
      {/* Onboarding hero — only for new users (0 subscriptions).
          Auto-dismisses on first subscription; can be closed manually. */}
      {user.subscriptions.length === 0 && (
        <HeroBanner channelCount={activeChannelCount} />
      )}

      {/* Welcome Section */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 bg-gradient-to-br from-sky-700 to-sky-950 rounded-xl flex items-center justify-center">
            <User className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">欢迎回来</h1>
            <p className="text-sm text-gray-500">{user.email}</p>
          </div>
        </div>
        <Badge variant="secondary" className="px-4 py-2 text-sm font-normal">
          💰 {user.points} 积分
        </Badge>
      </div>

      {/* Stock Temperature + WordCloud (client-side) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <DashboardWidgets />
      </div>

      {/* 今日必看 5 条(KOL 标记词,client-side) */}
      <TodayHighlights />

      {/* Action Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Link href="/zhibojian">
          <Button className="w-full h-12 text-base gap-2" size="lg">
            <Sparkles className="w-4 h-4" />
            进入直播间
            <ArrowRight className="w-4 h-4 ml-auto" />
          </Button>
        </Link>
        <Link href="/channels">
          <Button variant="outline" className="w-full h-12 text-base gap-2" size="lg">
            <MessageSquare className="w-4 h-4" />
            选择关注的频道
            <ArrowRight className="w-4 h-4 ml-auto" />
          </Button>
        </Link>
      </div>

      {/* Subscribed Channels */}
      {user.subscriptions.length > 0 && (
        <Card className="p-6">
          <div className="flex items-center justify-between mb-5">
            <h2 className="text-lg font-semibold text-gray-900">我的订阅</h2>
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
                  {sub.channel.icon || "📢"}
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

      {/* Recent Messages — client-side SWR with 20s polling */}
      <RecentMessages />
    </div>
  );
}
