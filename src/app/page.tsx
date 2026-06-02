import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { MessageSquare, Gift, Sparkles, TrendingUp, Radio, Waves } from "lucide-react";
import { Brand } from "@/components/brand";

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
            <Brand href="/" size="md" />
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
          <Brand size="xl" showSlogan className="items-center mb-6" />
          <p className="font-display italic text-2xl md:text-3xl text-sky-800 mb-2">
            "The first to feel the tide."
          </p>
          <p className="text-base md:text-lg text-ink-soft mb-10 max-w-2xl mx-auto">
            春江水暖鸭先知 — 顶级游资与私募，最先感知市场的潮汐。<br/>
            海鲸把他们同款的信号源汇聚一处，订阅即可同步接收。
          </p>
          <Link href="/register">
            <Button size="lg" className="text-lg px-10 h-12 bg-sky-900 hover:bg-sky-950">
              立即开始 · Join the Pod
            </Button>
          </Link>
        </div>

        {/* Features */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <Card className="p-6 text-center">
            <div className="w-12 h-12 bg-sky-100 rounded-xl flex items-center justify-center mx-auto mb-4">
              <Radio className="w-6 h-6 text-sky-700" />
            </div>
            <h3 className="font-semibold text-gray-900 mb-2">同频道 · Same Channel</h3>
            <p className="text-gray-600 text-sm">
              订阅即可进入与顶级游资相同的飞书信号源 — 同样的消息，更早的判断
            </p>
          </Card>
          <Card className="p-6 text-center">
            <div className="w-12 h-12 bg-emerald-100 rounded-xl flex items-center justify-center mx-auto mb-4">
              <Waves className="w-6 h-6 text-emerald-600" />
            </div>
            <h3 className="font-semibold text-gray-900 mb-2">行情温度</h3>
            <p className="text-gray-600 text-sm">
              A股温度计实时显示涨跌分布、涨停跌停家数，一眼看清当下冷热
            </p>
          </Card>
          <Card className="p-6 text-center">
            <div className="w-12 h-12 bg-purple-100 rounded-xl flex items-center justify-center mx-auto mb-4">
              <Gift className="w-6 h-6 text-purple-600" />
            </div>
            <h3 className="font-semibold text-gray-900 mb-2">邀请攒积分</h3>
            <p className="text-gray-600 text-sm">
              邀请好友注册，双方都能获得积分奖励。新用户立得 100 积分
            </p>
          </Card>
        </div>
      </main>
    </div>
  );
}