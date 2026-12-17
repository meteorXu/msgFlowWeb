import { auth } from "@/lib/auth";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  ArrowRight,
  BookMarked,
  Clock,
  FileText,
  Library,
  LineChart,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import ResearchChannelDigestPanel from "./research-channel-digest-panel";
import ResearchDigestPanel from "./research-digest-panel";
import ResearchSourceTimelinePanel from "./research-source-timeline-panel";
import ResearchStockQuickEntry from "./research-stock-quick-entry";
import ResearchStockSearch from "./research-stock-search";
import { RESEARCH_VIP_ANNUAL_COST } from "@/lib/subscription-display";

export const dynamic = "force-dynamic";

const RESEARCH_SIGNALS = [
  { label: "24h 滚动智库", icon: Clock },
  { label: "一手卖方研报", icon: FileText },
  { label: "事实验证链", icon: LineChart },
  { label: "个股事实账本", icon: Sparkles },
];

export default async function ResearchPage() {
  const session = await auth();
  const isVip = session?.user?.isVip === true;

  if (!isVip) {
    return <VipGate />;
  }

  return <ResearchList />;
}

function ResearchSignalChips() {
  return (
    <div className="mt-5 flex flex-wrap gap-2">
      {RESEARCH_SIGNALS.map(({ label, icon: Icon }) => (
        <span
          key={label}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-primary/20 bg-white/75 px-3 text-xs font-semibold text-primary shadow-sm backdrop-blur"
        >
          <Icon className="h-3.5 w-3.5" />
          {label}
        </span>
      ))}
    </div>
  );
}

function VipGate() {
  return (
    <div className="mx-auto w-full max-w-3xl">
      <div className="relative mb-6 overflow-hidden rounded-lg border border-primary/20 p-8 md:p-10">
        <div className="absolute inset-0 bg-gradient-to-br from-sky-500/10 via-white to-amber-500/10" />

        <div className="relative">
          <div className="mb-2 flex items-center gap-2">
            <Library className="h-4 w-4 text-primary" />
            <p className="text-xs font-medium uppercase tracking-widest text-primary">
              智库 · Research Desk
            </p>
            <Badge variant="outline" className="ml-2 gap-1 border-primary/40 text-primary">
              <ShieldCheck className="h-3 w-3" />
              VIP 限定
            </Badge>
          </div>
          <h1 className="mb-2 text-3xl font-bold tracking-tight md:text-4xl">
            机构情报与个股事实账本
          </h1>
          <p className="max-w-2xl text-sm leading-7 text-muted-foreground md:text-base">
            聚合 24 小时内的一手卖方研报、机构纪要、深度事件点评与产业链异动，并把个股线索沉淀成可验证的研究底稿。
          </p>
          <ResearchSignalChips />
        </div>
      </div>

      <Card className="rounded-lg">
        <CardHeader className="pb-2">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Sparkles className="h-4 w-4 text-primary" />
            开通智库 VIP，解锁机构级情报流
          </h2>
        </CardHeader>
        <CardContent className="space-y-3 pb-6">
          <ul className="space-y-2 text-sm leading-relaxed text-muted-foreground">
            <li>直达卖方研报、私募小圈、产业链调研和事件源等高信号内容。</li>
            <li>每 6 小时滚动生成智库摘要，提炼主线、分歧、催化和跟踪清单。</li>
            <li>个股页自动沉淀事实账本，保留原始消息、时间线和研报链接。</li>
            <li>热库优先保证速度，历史归档按需补齐深度。</li>
          </ul>
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            智库 VIP 年费 {RESEARCH_VIP_ANNUAL_COST.toLocaleString()} 积分，开通后按高级 VIP 权限访问研究频道。
          </div>
          <div className="flex flex-col gap-3 border-t border-border/60 pt-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              VIP 权限由管理员开通。联系 <span className="font-mono text-foreground">103451559@qq.com</span> 申请。
            </p>
            <Link
              href="/channels"
              className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-primary/40 px-4 text-sm font-medium text-primary transition-colors hover:bg-primary/5"
            >
              先看公开信源
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function ResearchList() {
  return (
    <div className="mx-auto w-full max-w-5xl">
      <div className="relative mb-8 overflow-hidden rounded-lg border border-primary/20 p-8 md:p-10">
        <div className="absolute inset-0 bg-[linear-gradient(135deg,rgba(14,116,144,0.10),rgba(255,255,255,0.88),rgba(245,158,11,0.10))] dark:bg-[linear-gradient(135deg,rgba(14,116,144,0.24),rgba(23,23,23,0.96),rgba(245,158,11,0.16))]" />

        <div className="relative grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-end">
          <div>
            <div className="mb-2 flex items-center gap-2">
              <Library className="h-4 w-4 text-primary" />
              <p className="text-xs font-medium uppercase tracking-[0.22em] text-primary">
                智库 · Research Desk
              </p>
              <Badge variant="outline" className="ml-2 gap-1 border-primary/40 text-primary">
                <ShieldCheck className="h-3 w-3" />
                24h 滚动更新
              </Badge>
            </div>

            <h1 className="mb-2 flex items-center gap-2 text-3xl font-bold tracking-tight md:text-4xl">
              <BookMarked className="h-7 w-7 flex-shrink-0 text-primary md:h-8 md:w-8" />
              机构情报与深度研判
            </h1>
            <p className="max-w-2xl text-sm leading-7 text-muted-foreground md:text-base">
              追踪一手卖方研报、机构纪要、产业链异动和深度事件点评，形成可复盘、可验证的研究底稿。
            </p>
            <ResearchSignalChips />
          </div>

          <ResearchStockQuickEntry />
        </div>
      </div>

      <div className="space-y-8">
        <ResearchDigestPanel />
        <ResearchChannelDigestPanel />
        <ResearchStockSearch />
        <section className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-sky-50 text-sky-800">
              <LineChart className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-700">Fact Ledger</p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight text-slate-950">个股搜索会自动沉淀事实账本</h2>
              <p className="mt-2 text-sm leading-7 text-slate-600">
                打开任意一个个股档案后，系统会把热库命中的催化、业绩、产业链、机构观点、风险和反证归入事实卡片，并保留原始证据用于盘后验证。
              </p>
            </div>
          </div>
        </section>
        <ResearchSourceTimelinePanel />
      </div>
    </div>
  );
}
