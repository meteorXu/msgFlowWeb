import { auth } from "@/lib/auth";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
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
import ResearchDigestPanel from "./research-digest-panel";
import ResearchStockSearch from "./research-stock-search";
import ResearchSourceTimelinePanel from "./research-source-timeline-panel";
import { RESEARCH_VIP_ANNUAL_COST } from "@/lib/subscription-display";

export const dynamic = "force-dynamic";

const RESEARCH_SIGNALS = [
  { label: "24小时新鲜出炉", icon: Clock },
  { label: "一手卖方研报", icon: FileText },
  { label: "深度事件点评", icon: LineChart },
  { label: "产业链异动追踪", icon: Sparkles },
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
      <div className="relative mb-6 overflow-hidden rounded-2xl border border-primary/20 p-8 md:p-10">
        <div className="absolute inset-0 bg-gradient-to-br from-indigo-500/10 via-violet-500/5 to-transparent" />
        <div className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-gradient-to-br from-indigo-500/20 to-violet-500/20 blur-3xl" />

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
            机构情报与深度研判
          </h1>
          <p className="max-w-2xl text-sm leading-7 text-muted-foreground md:text-base">
            聚合过去 24 小时内的一手卖方研报、机构纪要、深度事件点评与产业链异动，沉淀为可追踪的交易主线和风险敞口。
          </p>
          <ResearchSignalChips />
        </div>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Sparkles className="h-4 w-4 text-primary" />
            开通智库 VIP，解锁机构级情报流
          </h2>
        </CardHeader>
        <CardContent className="space-y-3 pb-6">
          <ul className="space-y-2 text-sm leading-relaxed text-muted-foreground">
            <li>直达卖方研报、私募小圈、产业链调研和黑火信息差等高信号源。</li>
            <li>每小时滚动生成过去 24 小时智库摘要，提炼主线、分歧、催化和跟踪清单。</li>
            <li>保留信源脉络回溯，快速定位结论背后的原始消息和研报链接。</li>
            <li>热表只保留近期高频内容，历史资料进入归档层，兼顾速度和沉淀。</li>
          </ul>
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            智库 VIP 年费 {RESEARCH_VIP_ANNUAL_COST.toLocaleString()} 积分，开通后按高级 VIP 权限访问智库频道。
          </div>
          <div className="flex flex-col gap-3 border-t border-border/60 pt-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              VIP 权限由管理员开通。联系 <span className="font-mono text-foreground">admin@msgflow.vip</span> 申请。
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
      <div className="relative mb-8 overflow-hidden rounded-2xl border border-primary/20 p-8 md:p-10">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_left,rgba(14,116,144,0.14),transparent_38%),linear-gradient(135deg,rgba(15,23,42,0.04),rgba(129,140,248,0.06),transparent)]" />
        <div className="pointer-events-none absolute inset-y-0 right-0 w-48 bg-[linear-gradient(180deg,transparent,rgba(99,102,241,0.09),transparent)]" />

        <div className="relative">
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
            追踪 24 小时新鲜出炉的一手卖方研报、机构纪要、产业链异动和深度事件点评，形成可复盘、可验证的研究底稿。
          </p>
          <ResearchSignalChips />
        </div>
      </div>

      <div className="space-y-8">
        <ResearchDigestPanel />
        <ResearchStockSearch />
        <ResearchSourceTimelinePanel />
      </div>
    </div>
  );
}
