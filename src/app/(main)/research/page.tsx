import { auth } from "@/lib/auth";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ArrowRight, BookMarked, Library, ShieldCheck, Sparkles } from "lucide-react";
import Link from "next/link";
import ResearchDigestPanel from "./research-digest-panel";
import ResearchSourceTimelinePanel from "./research-source-timeline-panel";
import { RESEARCH_VIP_ANNUAL_COST } from "@/lib/subscription-display";

export const dynamic = "force-dynamic";

export default async function ResearchPage() {
  const session = await auth();
  const isVip = session?.user?.isVip === true;

  if (!isVip) {
    return <VipGate />;
  }

  return <ResearchList />;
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
              智库 · Research
            </p>
            <Badge variant="outline" className="ml-2 gap-1 border-primary/40 text-primary">
              <ShieldCheck className="h-3 w-3" />
              VIP 限定
            </Badge>
          </div>
          <h1 className="mb-2 text-3xl font-bold tracking-tight md:text-4xl">
            机构信息与市场深度
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground md:text-base">
            集中跟踪机构研判、产业链线索、主题催化与市场情绪，附带聚合摘要与信源脉络回溯。
          </p>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Sparkles className="h-4 w-4 text-primary" />
            开通智库 VIP，享有以下权益
          </h2>
        </CardHeader>
        <CardContent className="space-y-3 pb-6">
          <ul className="space-y-2 text-sm leading-relaxed text-muted-foreground">
            <li>直达多类机构级研究信源，无需逐个订阅。</li>
            <li>支持今日智库聚合，自动提炼交易主线、催化因素、风险敞口与跟踪清单。</li>
            <li>支持最近 5 天信源脉络回溯，快速定位每个研究信源的原始信息底稿。</li>
            <li>保留 5 天滚动内容，降低低效噪声堆积。</li>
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
              先逛公开频道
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
              智库 · Research
            </p>
            <Badge variant="outline" className="ml-2 gap-1 border-primary/40 text-primary">
              <ShieldCheck className="h-3 w-3" />
              VIP 已开通
            </Badge>
          </div>

          <h1 className="mb-2 flex items-center gap-2 text-3xl font-bold tracking-tight md:text-4xl">
            <BookMarked className="h-7 w-7 flex-shrink-0 text-primary md:h-8 md:w-8" />
            机构信息与市场深度
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground md:text-base">
            上方查看今日智库聚合，下方按信源脉络回溯各研究频道的原始信息流。
          </p>
        </div>
      </div>

      <div className="space-y-8">
        <ResearchDigestPanel />
        <ResearchSourceTimelinePanel />
      </div>
    </div>
  );
}
