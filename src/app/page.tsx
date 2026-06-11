import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ArrowRight, BadgePercent, Radio, Sparkles, Waves } from "lucide-react";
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
            聚合买方资金动向、卖方研究线索与产业链高频信息。<br/>
            将分散信源沉淀为可跟踪、可复盘、可执行的市场情报流。
          </p>
          <Link href="/register">
            <Button size="lg" className="text-lg px-10 h-12 bg-sky-900 hover:bg-sky-950">
              立即开始 · Join the Pod
            </Button>
          </Link>
          <Link
            href="/register?next=%2Fbrief%2Ftoday"
            className="mx-auto mt-5 flex max-w-xl items-center justify-between gap-3 rounded-xl border border-amber-300 bg-white px-4 py-3 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-amber-400 hover:shadow-md"
          >
            <span className="flex min-w-0 items-center gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                <BadgePercent className="h-5 w-5" />
              </span>
              <span className="min-w-0">
                <span className="mb-1 inline-flex rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-white">
                  限时免费
                </span>
                <span className="block truncate text-sm font-semibold text-gray-950">
                  盘前早知道：开盘前重点线索与大V策略聚合
                </span>
              </span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-sky-800">
              查看
              <ArrowRight className="h-4 w-4" />
            </span>
          </Link>
        </div>

        {/* Features */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <Card className="p-6 text-center">
            <div className="w-12 h-12 bg-sky-100 rounded-xl flex items-center justify-center mx-auto mb-4">
              <Radio className="w-6 h-6 text-sky-700" />
            </div>
            <h3 className="font-semibold text-gray-900 mb-2">机构信号源接入</h3>
            <p className="text-gray-600 text-sm">
              聚合高净值资金、私募投研与活跃交易席位关注的信息源，缩短信号发现到交易验证的路径。
            </p>
          </Card>
          <Card className="p-6 text-center">
            <div className="w-12 h-12 bg-emerald-100 rounded-xl flex items-center justify-center mx-auto mb-4">
              <Waves className="w-6 h-6 text-emerald-600" />
            </div>
            <h3 className="font-semibold text-gray-900 mb-2">市场宽度监测</h3>
            <p className="text-gray-600 text-sm">
              追踪涨跌家数、涨跌停结构与情绪温度，辅助判断指数背离、风险偏好和短线拥挤度。
            </p>
          </Card>
          <Card className="p-6 text-center">
            <div className="w-12 h-12 bg-amber-100 rounded-xl flex items-center justify-center mx-auto mb-4">
              <Sparkles className="w-6 h-6 text-amber-700" />
            </div>
            <h3 className="font-semibold text-gray-900 mb-2">智库研究中枢</h3>
            <p className="text-gray-600 text-sm">
              汇总机构观点、产业趋势、主题催化与风险提示，形成每日研究摘要与信源脉络。
            </p>
          </Card>
        </div>
      </main>
    </div>
  );
}
