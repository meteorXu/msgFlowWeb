"use client";

import Link from "next/link";
import { useEffect } from "react";
import { ArrowRight, ClipboardList, Flame, MessageCircleQuestion, Radio, Stethoscope } from "lucide-react";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from "@/lib/site-metadata";
import { gsap, ScrollTrigger } from "@/lib/gsap-ssr";
import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";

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
        description: "注册后可使用 AI 个股体检、盘后复盘、问海鲸等功能。",
      },
    },
  ],
};

const AI_FEATURES = [
  { icon: Stethoscope, name: "个股 AI 体检", desc: "输入你手里的票,AI 把一线大佬 / 机构最近怎么看它,提炼成一张人话卡片。" },
  { icon: ClipboardList, name: "盘后复盘", desc: "今天发生了啥、明天看什么,一张看得懂、能分享的复盘卡。" },
  { icon: Flame, name: "今日题材", desc: "今天最热的题材,一图讲清楚为什么火、涉及哪些股。" },
  { icon: MessageCircleQuestion, name: "问海鲸", desc: "盘面问题随便问,AI 基于一线情报,用大白话回答并注明来源。" },
];

export default async function LandingPage() {
  const session = await auth();
  if (session?.user) redirect("/home"); // 已登录直接进工作台

  return <LandingPageClient />;
}

function LandingPageClient() {
  useEffect(() => {
    // Hero 视差效果
    gsap.to(".hero-content", {
      y: -50,
      opacity: 0.8,
      scrollTrigger: {
        trigger: ".hero-section",
        start: "top top",
        end: "bottom top",
        scrub: 1.5,
      },
    });

    // AI 功能卡片依次揭示
    gsap.fromTo(
      ".feature-card",
      { opacity: 0, y: 40 },
      {
        opacity: 1,
        y: 0,
        duration: 0.6,
        stagger: 0.15,
        ease: "power2.out",
        scrollTrigger: {
          trigger: ".features-grid",
          start: "top 80%",
        },
      }
    );

    return () => {
      ScrollTrigger.getAll().forEach(t => t.kill());
    };
  }, []);

  return (
    <div className="min-h-screen bg-[linear-gradient(135deg,#0f172a_0%,#1e3a5f_100%)]">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(homeJsonLd) }} />

      {/* 顶栏 */}
      <header className="sticky top-0 z-50 border-b border-white/10 bg-slate-950/80 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Brand href="/" size="md" className="drop-shadow-[0_0_24px_rgba(8,145,178,0.5)]" />
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link href="/login">
              <Button variant="ghost" className="h-9 text-white hover:bg-white/10">登录</Button>
            </Link>
            <Link href="/register">
              <Button className="h-9 bg-sky-600 hover:bg-sky-700">免费注册</Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 sm:px-6">
        {/* Hero */}
        <section className="hero-section flex min-h-[calc(100vh-4rem)] items-center justify-center py-16 text-center md:py-24">
          <div className="hero-content glass-panel mx-auto w-full max-w-4xl rounded-2xl p-8 shadow-custom-lg md:p-12">
            <Brand size="xl" showSlogan className="mb-6 items-center drop-shadow-[0_0_24px_rgba(8,145,178,0.5)]" />
            <h1 className="mx-auto max-w-3xl font-serif-cn text-display-md font-bold tracking-display leading-display text-slate-900">
              一线大佬、机构的盘面情报,AI 帮你看懂
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-base leading-8 text-slate-600 md:text-lg">
              海鲸聚合几十个一线 KOL / 机构群的实时讨论、研报与产业链动向,用 AI 翻译成你看得懂、能分享的人话卡片。
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link href="/register">
                <Button size="lg" className="h-12 bg-sky-600 px-10 text-base hover:bg-sky-700">
                  免费注册,开始用 AI 看盘
                </Button>
              </Link>
              <Link href="/login">
                <Button size="lg" variant="outline" className="h-12 border-slate-300 px-8 text-base hover:bg-slate-50">
                  已有账号,登录
                </Button>
              </Link>
            </div>
          </div>
        </section>

        {/* AI 功能 */}
        <section className="pb-4">
          <h2 className="mb-1 text-center text-xl font-bold text-white md:text-2xl">AI 能帮你做什么</h2>
          <p className="mb-8 text-center text-sm text-slate-300">把碎片化的盘面噪音,变成看得懂、能行动、能分享的内容</p>
          <div className="features-grid grid grid-cols-1 gap-4 sm:grid-cols-2">
            {AI_FEATURES.map((f) => (
              <Link
                key={f.name}
                href="/register"
                className="feature-card group flex items-start gap-4 rounded-xl border border-white/10 bg-white/5 p-5 shadow-custom-sm backdrop-blur transition-all hover:border-sky-400/50 hover:bg-white/10"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-sky-500/20 text-sky-400">
                  <f.icon className="h-6 w-6" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1 font-semibold text-white">
                    {f.name}
                    <ArrowRight className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-sky-400" />
                  </div>
                  <p className="mt-1 text-sm leading-6 text-slate-300">{f.desc}</p>
                </div>
              </Link>
            ))}
          </div>
        </section>

        {/* 底层能力 */}
        <section className="py-10">
          <div className="flex items-center gap-4 rounded-xl border border-white/10 bg-white/5 p-5 backdrop-blur">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-400">
              <Radio className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-white">还有:一线情报实时流 + 盘前早知道</h3>
              <p className="mt-1 text-sm leading-6 text-slate-300">
                订阅你关注的频道,实时看一线信源;每天开盘前还有 AI 生成的《盘前早知道》。
              </p>
            </div>
          </div>
        </section>

        {/* 结尾 CTA */}
        <section className="pb-16 text-center">
          <div className="rounded-2xl bg-sky-600 px-6 py-10 text-white shadow-custom-lg md:py-12">
            <h2 className="text-2xl font-bold md:text-3xl">现在免费注册,开始用 AI 看盘</h2>
            <p className="mx-auto mt-2 max-w-xl text-sm text-sky-100">注册即可使用 AI 个股体检、盘后复盘、问海鲸等全部功能。</p>
            <Link href="/register" className="mt-6 inline-block">
              <Button size="lg" className="h-12 bg-white px-10 text-base text-sky-700 hover:bg-sky-50">
                免费注册
              </Button>
            </Link>
          </div>
          <p className="mt-6 text-xs leading-5 text-slate-400">
            海鲸为信息聚合与观点呈现工具,不构成任何投资建议。市场有风险,决策需独立判断。
          </p>
        </section>
      </main>
    </div>
  );
}
