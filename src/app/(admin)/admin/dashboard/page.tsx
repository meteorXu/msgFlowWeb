import { prisma } from "@/lib/db";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Users, MessageSquare, Gift, FileText, Settings, UserCog, Bot } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function AdminDashboardPage() {
  const userCount = await prisma.user.count();
  const channelCount = await prisma.channel.count();
  const subscriptionCount = await prisma.subscription.count();
  const messageCount = await prisma.message.count();

  const recentUsers = await prisma.user.findMany({
    take: 5,
    orderBy: { createdAt: "desc" },
    select: { email: true, createdAt: true, points: true },
  });

  return (
    <div className="w-full space-y-8">
      {/* Page Header */}
      <div className="flex justify-between items-center">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 bg-blue-100 rounded-xl flex items-center justify-center">
            <FileText className="w-6 h-6 text-blue-600" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">管理后台</h1>
            <p className="text-sm text-gray-500">系统总览</p>
          </div>
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
              <Users className="w-5 h-5 text-blue-600" />
            </div>
            <span className="text-sm text-gray-500">用户</span>
          </div>
          <p className="text-2xl font-semibold text-gray-900">{userCount}</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 bg-emerald-100 rounded-lg flex items-center justify-center">
              <MessageSquare className="w-5 h-5 text-emerald-600" />
            </div>
            <span className="text-sm text-gray-500">频道</span>
          </div>
          <p className="text-2xl font-semibold text-gray-900">{channelCount}</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center">
              <Gift className="w-5 h-5 text-purple-600" />
            </div>
            <span className="text-sm text-gray-500">订阅</span>
          </div>
          <p className="text-2xl font-semibold text-gray-900">{subscriptionCount}</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 bg-amber-100 rounded-lg flex items-center justify-center">
              <FileText className="w-5 h-5 text-amber-600" />
            </div>
            <span className="text-sm text-gray-500">消息</span>
          </div>
          <p className="text-2xl font-semibold text-gray-900">{messageCount}</p>
        </Card>
      </div>

      {/* Management Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Link href="/admin/channels">
          <Card className="p-5 hover:shadow-md transition-shadow cursor-pointer h-full">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
                <MessageSquare className="w-5 h-5 text-blue-600" />
              </div>
              <h3 className="font-medium text-gray-900">频道管理</h3>
            </div>
            <p className="text-sm text-gray-600">
              添加、编辑或删除频道，配置订阅费用
            </p>
          </Card>
        </Link>
        <Link href="/admin/users">
          <Card className="p-5 hover:shadow-md transition-shadow cursor-pointer h-full">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 bg-emerald-100 rounded-lg flex items-center justify-center">
                <UserCog className="w-5 h-5 text-emerald-600" />
              </div>
              <h3 className="font-medium text-gray-900">用户管理</h3>
            </div>
            <p className="text-sm text-gray-600">
              查看和管理用户账户，修改积分余额
            </p>
          </Card>
        </Link>
        <Link href="/admin/llm-usage">
          <Card className="p-5 hover:shadow-md transition-shadow cursor-pointer h-full">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center">
                <Bot className="w-5 h-5 text-purple-600" />
              </div>
              <h3 className="font-medium text-gray-900">LLM 使用统计</h3>
            </div>
            <p className="text-sm text-gray-600">
              查看 Token 消耗和 API 调用情况
            </p>
          </Card>
        </Link>
        <Link href="/admin/settings">
          <Card className="p-5 hover:shadow-md transition-shadow cursor-pointer h-full">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 bg-gray-100 rounded-lg flex items-center justify-center">
                <Settings className="w-5 h-5 text-gray-600" />
              </div>
              <h3 className="font-medium text-gray-900">系统设置</h3>
            </div>
            <p className="text-sm text-gray-600">
              配置同步频率和其他系统选项
            </p>
          </Card>
        </Link>
      </div>

      {/* Recent Users */}
      <Card className="p-6">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-semibold text-gray-900">最近注册用户</h2>
        </div>

        {recentUsers.length === 0 ? (
          <div className="text-center py-12">
            <div className="w-14 h-14 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <Users className="w-7 h-7 text-gray-400" />
            </div>
            <h3 className="text-base font-medium text-gray-900 mb-1">暂无用户</h3>
          </div>
        ) : (
          <div className="space-y-1">
            {recentUsers.map((user) => (
              <div
                key={user.email}
                className="flex justify-between items-center p-3 rounded-lg hover:bg-gray-50 transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-blue-100 rounded-full flex items-center justify-center">
                    <span className="text-blue-600 text-sm font-medium">
                      {user.email.charAt(0).toUpperCase()}
                    </span>
                  </div>
                  <div>
                    <p className="font-medium text-gray-900">{user.email}</p>
                    <p className="text-sm text-gray-500">
                      {new Date(user.createdAt).toLocaleDateString("zh-CN")}
                    </p>
                  </div>
                </div>
                <Badge variant="secondary">{user.points} 积分</Badge>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}