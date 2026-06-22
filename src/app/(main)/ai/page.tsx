import Link from "next/link";
import { ArrowRight, ClipboardList, Flame, Gauge, Mail, MessageCircleQuestion, Sparkles, Stethoscope } from "lucide-react";

export const metadata = { title: "AI 工具 · 海鲸" };

const TONES: Record<string, string> = {
  sky: "bg-sky-50 text-sky-600",
  emerald: "bg-emerald-50 text-emerald-600",
  rose: "bg-rose-50 text-rose-600",
  amber: "bg-amber-50 text-amber-600",
  violet: "bg-violet-50 text-violet-600",
};

const TOOLS = [
  { href: "/stock", icon: Stethoscope, tone: "sky", name: "个股体检", desc: "输入你的票,AI 把一线大佬 / 机构最近怎么看它,提炼成一张人话卡片。" },
  { href: "/recap", icon: ClipboardList, tone: "emerald", name: "盘后复盘", desc: "今天发生了啥、明天看什么,一张看得懂、能分享的复盘卡。" },
  { href: "/themes", icon: Flame, tone: "rose", name: "今日题材", desc: "今天最热的题材,一图讲清楚为什么火、涉及哪些股。" },
  { href: "/sentiment", icon: Gauge, tone: "amber", name: "情绪温度计", desc: "今天市场情绪如何,加上给新手的风险提醒。" },
  { href: "/digest", icon: Mail, tone: "violet", name: "我的贴身简报", desc: "汇总你订阅频道过去 15 小时的动态,做成专属简报。" },
  { href: "/ask", icon: MessageCircleQuestion, tone: "sky", name: "问海鲸", desc: "盘面问题随便问,AI 基于一线情报用大白话回答并注明来源。" },
];

export default function AiHubPage() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 md:py-14">
      {/* Hero */}
      <header className="mb-8 md:mb-12">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-700">
          <Sparkles className="h-3.5 w-3.5" /> AI 工具
        </div>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900 md:text-4xl">
          用 AI 把一线情报变成看得懂的卡片
        </h1>
        <p className="mt-2.5 max-w-2xl text-sm leading-7 text-slate-500 md:text-base">
          把几十个一线大佬 / 机构群的盘面情报,翻译成你看得懂、能用、能分享的内容。
        </p>
      </header>

      {/* 工具卡片 */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {TOOLS.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className="group flex flex-col rounded-2xl border border-gray-200 bg-white p-6 shadow-sm transition-all duration-200 hover:-translate-y-1 hover:border-sky-200 hover:shadow-lg"
          >
            <div className={`mb-4 flex h-12 w-12 items-center justify-center rounded-xl ${TONES[t.tone] ?? TONES.sky}`}>
              <t.icon className="h-6 w-6" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">{t.name}</h2>
            <p className="mt-1.5 flex-1 text-sm leading-6 text-slate-500">{t.desc}</p>
            <span className="mt-5 inline-flex items-center gap-1 text-sm font-medium text-sky-600">
              进入
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </span>
          </Link>
        ))}
      </div>

      <p className="mt-10 text-center text-xs leading-5 text-slate-400">
        以上均为信息聚合与观点呈现,不构成任何投资建议。市场有风险,决策需独立判断。
      </p>
    </div>
  );
}
