import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowRight, BadgePercent, BookOpenText, Radio, ShieldCheck, Waves } from "lucide-react";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from "@/lib/site-metadata";

const homeJsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: SITE_NAME,
      url: SITE_URL,
      logo: `${SITE_URL}/logo-whale.svg`,
      description: SITE_DESCRIPTION,
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: SITE_URL,
      name: SITE_TITLE,
      inLanguage: "zh-CN",
      publisher: { "@id": `${SITE_URL}/#organization` },
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${SITE_URL}/#software`,
      name: SITE_NAME,
      applicationCategory: "FinanceApplication",
      operatingSystem: "Web",
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "CNY",
        description: "注册后可访问公开频道、盘前早知道和部分研究入口。",
      },
    },
  ],
};

export default async function HomePage() {
  const session = await auth();

  if (session?.user) {
    redirect("/dashboard");
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(homeJsonLd) }}
      />
      <header className="sticky top-0 z-50 border-b border-gray-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between">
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

      <main className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <section className="mb-16 text-center">
          <Brand size="xl" showSlogan className="mb-6 items-center" />
          <p className="mb-2 font-display text-2xl italic text-sky-800 md:text-3xl">
            "The first to feel the tide."
          </p>
          <h1 className="mx-auto max-w-4xl text-4xl font-semibold tracking-tight text-gray-950 md:text-6xl">
            盘前情报、个股事实账本和盘后验证链
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-8 text-ink-soft md:text-lg">
            聚合一线信源、卖方研报、产业链异动和事件催化，把碎片市场噪音压缩成可追踪、可验证、可复盘的交易研究底稿。
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link href="/register">
              <Button size="lg" className="h-12 bg-sky-900 px-10 text-lg hover:bg-sky-950">
                开始接入情报流
              </Button>
            </Link>
            <Link href="/research-intelligence">
              <Button size="lg" variant="outline" className="h-12 px-8">
                查看个股情报档案
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
          </div>

          <Link
            href="/register?next=%2Fbrief%2Ftoday"
            className="mx-auto mt-5 flex max-w-xl items-center justify-between gap-3 rounded-lg border border-amber-300 bg-white px-4 py-3 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-amber-400 hover:shadow-md"
          >
            <span className="flex min-w-0 items-center gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-amber-100 text-amber-700">
                <BadgePercent className="h-5 w-5" />
              </span>
              <span className="min-w-0">
                <span className="mb-1 inline-flex rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-white">
                  限时免费
                </span>
                <span className="block truncate text-sm font-semibold text-gray-950">
                  盘前早知道：隔夜观点、题材催化、开盘风险与待验证清单
                </span>
              </span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-sky-800">
              查看
              <ArrowRight className="h-4 w-4" />
            </span>
          </Link>
        </section>

        <section className="grid grid-cols-1 gap-6 md:grid-cols-3">
          <Link href="/live-market-feed" className="block">
            <Card className="h-full rounded-lg p-6 text-center transition-all hover:-translate-y-0.5 hover:border-sky-200 hover:shadow-md">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-md bg-sky-100">
                <Radio className="h-6 w-6 text-sky-700" />
              </div>
              <h2 className="mb-2 font-semibold text-gray-900">一线信源实时接入</h2>
              <p className="text-sm leading-6 text-gray-600">
                覆盖交易席位、研究频道和事件源，从信号出现开始保留来源和时间线。
              </p>
            </Card>
          </Link>
          <Link href="/premarket-brief" className="block">
            <Card className="h-full rounded-lg p-6 text-center transition-all hover:-translate-y-0.5 hover:border-emerald-200 hover:shadow-md">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-md bg-emerald-100">
                <Waves className="h-6 w-6 text-emerald-600" />
              </div>
              <h2 className="mb-2 font-semibold text-gray-900">盘前策略与待验证清单</h2>
              <p className="text-sm leading-6 text-gray-600">
                把隔夜观点压缩成开盘前简报，并保留盘后要核对的假设和风险点。
              </p>
            </Card>
          </Link>
          <Link href="/research-intelligence" className="block">
            <Card className="h-full rounded-lg p-6 text-center transition-all hover:-translate-y-0.5 hover:border-amber-200 hover:shadow-md">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-md bg-amber-100">
                <BookOpenText className="h-6 w-6 text-amber-700" />
              </div>
              <h2 className="mb-2 font-semibold text-gray-900">个股情报档案</h2>
              <p className="text-sm leading-6 text-gray-600">
                将催化、业绩、机构观点、风险和反证沉淀成可追溯的事实账本。
              </p>
            </Card>
          </Link>
        </section>

        <section className="mt-10 rounded-lg border border-gray-200 bg-white p-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-gray-950">
                <ShieldCheck className="h-4 w-4 text-sky-800" />
                研究闭环
              </div>
              <p className="text-sm leading-6 text-gray-600">
                从盘前假设、盘中观察到盘后验证，MsgFlow 现在更像交易研究操作台，而不是消息列表。
              </p>
            </div>
            <Link href="/register?next=%2Fresearch">
              <Button variant="outline" className="h-9">
                进入研究台
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
