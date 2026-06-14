import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ArrowRight, BadgePercent, BookOpenText, Radio, Sparkles, Waves } from "lucide-react";
import { Brand } from "@/components/brand";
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
      publisher: {
        "@id": `${SITE_URL}/#organization`,
      },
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
        description: "注册后可访问公开频道和限免盘前早知道，部分智库内容需要订阅或管理员开通。",
      },
    },
    {
      "@type": "FAQPage",
      "@id": `${SITE_URL}/#faq`,
      inLanguage: "zh-CN",
      mainEntity: [
        {
          "@type": "Question",
          name: "鲸流 MsgFlow 提供什么类型的金融情报？",
          acceptedAnswer: {
            "@type": "Answer",
            text: "鲸流 MsgFlow 聚合A股盘前策略、卖方研报、产业链异动、机构调研、短线情绪温度和频道消息流，用于盘前准备、个股研究和主题复盘。",
          },
        },
        {
          "@type": "Question",
          name: "盘前早知道覆盖哪些内容？",
          acceptedAnswer: {
            "@type": "Answer",
            text: "盘前早知道聚合隔夜大V策略、题材催化、开盘风险、OCR图片文字和链接资料，形成开盘前可追踪的策略摘要。",
          },
        },
        {
          "@type": "Question",
          name: "今日智库聚合如何更新？",
          acceptedAnswer: {
            "@type": "Answer",
            text: "今日智库聚合面向机构信息、机构小密圈、嗅嗅挖金、黑火信息差等研究频道，按过去24小时滚动汇总卖方研报、事件点评和产业链线索。",
          },
        },
      ],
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

      <main className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8">
        <div className="mb-20 text-center">
          <Brand size="xl" showSlogan className="mb-6 items-center" />
          <p className="mb-2 font-display text-2xl italic text-sky-800 md:text-3xl">
            "The first to feel the tide."
          </p>
          <p className="mx-auto mb-10 max-w-2xl text-base text-ink-soft md:text-lg">
            捕捉资金流向、卖方研报、产业链异动和事件催化，<br />
            把碎片化市场噪音压缩成可跟踪、可复盘、可执行的交易情报。
          </p>
          <Link href="/register">
            <Button size="lg" className="h-12 bg-sky-900 px-10 text-lg hover:bg-sky-950">
              开始接入情报流 · Join the Pod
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
                  盘前早知道：隔夜大V策略、题材催化与开盘风险清单
                </span>
              </span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-sky-800">
              查看
              <ArrowRight className="h-4 w-4" />
            </span>
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          <Link href="/live-market-feed" className="block">
          <Card className="h-full p-6 text-center transition-all hover:-translate-y-0.5 hover:border-sky-200 hover:shadow-md">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-sky-100">
              <Radio className="h-6 w-6 text-sky-700" />
            </div>
            <h3 className="mb-2 font-semibold text-gray-900">一线信源实时接入</h3>
            <p className="text-sm leading-6 text-gray-600">
              覆盖私募投研、活跃交易席位、大V复盘和机构小圈，缩短从信号出现到交易验证的路径。
            </p>
          </Card>
          </Link>
          <Link href="/premarket-brief" className="block">
          <Card className="h-full p-6 text-center transition-all hover:-translate-y-0.5 hover:border-emerald-200 hover:shadow-md">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-100">
              <Waves className="h-6 w-6 text-emerald-600" />
            </div>
            <h3 className="mb-2 font-semibold text-gray-900">盘前策略与情绪温度</h3>
            <p className="text-sm leading-6 text-gray-600">
              跟踪隔夜观点、明日思路、题材催化和短线风险偏好，识别开盘前的分歧与情绪拐点。
            </p>
          </Card>
          </Link>
          <Link href="/research-intelligence" className="block">
          <Card className="h-full p-6 text-center transition-all hover:-translate-y-0.5 hover:border-amber-200 hover:shadow-md">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100">
              <BookOpenText className="h-6 w-6 text-amber-700" />
            </div>
            <h3 className="mb-2 font-semibold text-gray-900">24h 智库研究中枢</h3>
            <p className="text-sm leading-6 text-gray-600">
              聚合卖方研报、深度事件点评和产业链线索，沉淀每日主线、分歧、催化与风险敞口。
            </p>
          </Card>
          </Link>
        </div>
      </main>
    </div>
  );
}
