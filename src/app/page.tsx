import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { MessageSquare, Gift, Sparkles } from "lucide-react";

export default async function HomePage() {
  const session = await auth();

  if (session?.user) {
    redirect("/dashboard");
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200 sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">
            <Link href="/" className="flex items-center gap-2">
              <div className="w-9 h-9 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-xl flex items-center justify-center">
                <span className="text-white text-lg">📺</span>
              </div>
              <span className="text-xl font-semibold text-gray-900">msgFlowWeb</span>
            </Link>
            <div className="flex gap-3">
              <Link href="/login">
                <Button variant="ghost">登录</Button>
              </Link>
              <Link href="/register">
                <Button>注册</Button>
              </Link>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20">
        {/* Hero */}
        <div className="text-center mb-20">
          <div className="w-20 h-20 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-2xl flex items-center justify-center mx-auto mb-6">
            <span className="text-white text-4xl">📺</span>
          </div>
          <h1 className="text-4xl font-bold text-gray-900 mb-4">
            订阅飞书频道内容
          </h1>
          <p className="text-xl text-gray-600 mb-10 max-w-2xl mx-auto">
            浏览并订阅你感兴趣的飞书频道，在统一直观的界面中查看最新消息
          </p>
          <Link href="/register">
            <Button size="lg" className="text-lg px-10 h-12">
              立即开始
            </Button>
          </Link>
        </div>

        {/* Features */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <Card className="p-6 text-center">
            <div className="w-12 h-12 bg-blue-100 rounded-xl flex items-center justify-center mx-auto mb-4">
              <MessageSquare className="w-6 h-6 text-blue-600" />
            </div>
            <h3 className="font-semibold text-gray-900 mb-2">订阅频道</h3>
            <p className="text-gray-600 text-sm">
              使用积分订阅你感兴趣的飞书频道，获取精选内容
            </p>
          </Card>
          <Card className="p-6 text-center">
            <div className="w-12 h-12 bg-emerald-100 rounded-xl flex items-center justify-center mx-auto mb-4">
              <Sparkles className="w-6 h-6 text-emerald-600" />
            </div>
            <h3 className="font-semibold text-gray-900 mb-2">实时更新</h3>
            <p className="text-gray-600 text-sm">
              在一个界面查看所有订阅频道的最新消息，不错过任何重要内容
            </p>
          </Card>
          <Card className="p-6 text-center">
            <div className="w-12 h-12 bg-purple-100 rounded-xl flex items-center justify-center mx-auto mb-4">
              <Gift className="w-6 h-6 text-purple-600" />
            </div>
            <h3 className="font-semibold text-gray-900 mb-2">邀请赚积分</h3>
            <p className="text-gray-600 text-sm">
              邀请好友注册，双方都能获得积分奖励。新用户立得100积分
            </p>
          </Card>
        </div>
      </main>
    </div>
  );
}