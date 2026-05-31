import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { redirect } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { MessageSquare, Gift, Sparkles, ArrowRight, User } from "lucide-react";
import { ChevronRight } from "lucide-react";

export default async function DashboardPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    include: {
      subscriptions: {
        include: {
          channel: true,
        },
      },
    },
  });

  if (!user) redirect("/login");

  const recentMessages = await prisma.message.findMany({
    where: {
      channelId: {
        in: user.subscriptions.map((s) => s.channelId),
      },
    },
    orderBy: { createdAt: "desc" },
    take: 5,
    include: { channel: true },
  });

  const invitedCount = await prisma.user.count({
    where: { invitedBy: user.id },
  });

  return (
    <div className="w-full space-y-8">
      {/* Welcome Section */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-xl flex items-center justify-center">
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

      {/* Stats Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
              <MessageSquare className="w-5 h-5 text-blue-600" />
            </div>
            <span className="text-sm text-gray-500">订阅频道</span>
          </div>
          <p className="text-2xl font-semibold text-gray-900">{user.subscriptions.length}</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 bg-emerald-100 rounded-lg flex items-center justify-center">
              <Gift className="w-5 h-5 text-emerald-600" />
            </div>
            <span className="text-sm text-gray-500">邀请好友</span>
          </div>
          <p className="text-2xl font-semibold text-gray-900">{invitedCount}</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center">
              <Sparkles className="w-5 h-5 text-purple-600" />
            </div>
            <span className="text-sm text-gray-500">邀请码</span>
          </div>
          <p className="text-lg font-semibold font-mono text-purple-600">{user.inviteCode}</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 bg-amber-100 rounded-lg flex items-center justify-center">
              <MessageSquare className="w-5 h-5 text-amber-600" />
            </div>
            <span className="text-sm text-gray-500">注册时间</span>
          </div>
          <p className="text-base font-medium text-gray-700">
            {user.createdAt.toLocaleDateString("zh-CN")}
          </p>
        </Card>
      </div>

      {/* Action Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Link href="/channels">
          <Button className="w-full h-12 text-base gap-2" size="lg">
            <Sparkles className="w-4 h-4" />
            浏览频道
            <ArrowRight className="w-4 h-4 ml-auto" />
          </Button>
        </Link>
        <Link href="/invite">
          <Button variant="outline" className="w-full h-12 text-base gap-2" size="lg">
            <Gift className="w-4 h-4" />
            邀请好友赚积分
            <ArrowRight className="w-4 h-4 ml-auto" />
          </Button>
        </Link>
      </div>

      {/* Subscribed Channels */}
      {user.subscriptions.length > 0 && (
        <Card className="p-6">
          <div className="flex items-center justify-between mb-5">
            <h2 className="text-lg font-semibold text-gray-900">我的订阅</h2>
            <Link href="/channels" className="text-sm text-blue-600 hover:text-blue-700">
              查看全部
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {user.subscriptions.map((sub) => (
              <Link
                key={sub.channel.id}
                href={`/content/${sub.channel.id}`}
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

      {/* Recent Messages */}
      <Card className="p-6">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-semibold text-gray-900">最近消息</h2>
          {user.subscriptions.length > 0 && (
            <Link href="/channels" className="text-sm text-blue-600 hover:text-blue-700">
              查看全部
            </Link>
          )}
        </div>

        {recentMessages.length === 0 ? (
          <div className="text-center py-12">
            <div className="w-14 h-14 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <MessageSquare className="w-7 h-7 text-gray-400" />
            </div>
            <h3 className="text-base font-medium text-gray-900 mb-1">暂无消息</h3>
            <p className="text-sm text-gray-500 mb-4">订阅频道后即可查看最新消息</p>
            <Link href="/channels">
              <Button size="sm">去订阅</Button>
            </Link>
          </div>
        ) : (
          <div className="space-y-1">
            {recentMessages.map((msg) => (
              <Link
                key={msg.id}
                href={`/content/${msg.channel.id}`}
                className="flex items-start gap-4 p-3 rounded-lg hover:bg-gray-50 transition-colors"
              >
                <div className="w-10 h-10 bg-gray-100 rounded-lg flex items-center justify-center text-lg flex-shrink-0">
                  {msg.channel.icon || "📢"}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <span className="font-medium text-sm text-gray-900 truncate">
                      {msg.channel.name}
                    </span>
                    <span className="text-xs text-gray-400 whitespace-nowrap">
                      {new Date(msg.createdAt).toLocaleDateString("zh-CN")}
                    </span>
                  </div>
                  <p className="text-sm text-gray-500 truncate">
                    {msg.content || "暂无内容"}
                  </p>
                </div>
                <ChevronRight className="w-4 h-4 text-gray-400 flex-shrink-0" />
              </Link>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}