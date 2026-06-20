import Link from "next/link";
import { Stethoscope, ClipboardList, Flame, Gauge, Mail, MessageCircleQuestion, ChevronRight } from "lucide-react";

export const metadata = { title: "AI 工具 · 海鲸" };

const TOOLS = [
  { href: "/stock", icon: Stethoscope, name: "个股体检", desc: "输入你的票,看大佬 / 机构最近怎么看它" },
  { href: "/recap", icon: ClipboardList, name: "盘后复盘", desc: "今天发生了啥、明天看什么,一张人话卡" },
  { href: "/themes", icon: Flame, name: "今日题材", desc: "今天最热的题材,一图看懂为什么火" },
  { href: "/sentiment", icon: Gauge, name: "情绪温度计", desc: "今天市场情绪如何 + 给新手的提醒" },
  { href: "/digest", icon: Mail, name: "我的贴身简报", desc: "只看你订阅的频道,汇总今天的动态" },
  { href: "/ask", icon: MessageCircleQuestion, name: "问海鲸", desc: "盘面问题,基于一线情报用人话回答" },
];

export default function AiHubPage() {
  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-8">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">AI 工具</h1>
        <p className="mt-1.5 text-sm text-slate-500">
          把几十个一线大佬 / 机构群的情报,用 AI 翻译成你看得懂、能分享的卡片。
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {TOOLS.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className="group flex items-start gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm transition-colors hover:border-sky-300"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-600">
              <t.icon className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1">
                <span className="font-semibold text-slate-900">{t.name}</span>
                <ChevronRight className="h-4 w-4 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-sky-400" />
              </div>
              <p className="mt-0.5 text-xs leading-5 text-slate-500">{t.desc}</p>
            </div>
          </Link>
        ))}
      </div>

      <p className="mt-6 text-center text-[11px] leading-5 text-slate-400">
        以上均为信息聚合与观点呈现,不构成任何投资建议。市场有风险,决策需独立判断。
      </p>
    </div>
  );
}
