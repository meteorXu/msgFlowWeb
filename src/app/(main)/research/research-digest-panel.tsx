"use client";

import useSWR from "swr";
import { BarChart3, Clock, FileText, Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { BriefRenderer } from "@/components/brief-renderer";

interface ResearchDigest {
  content: string;
  generatedAt: string;
  model: string;
  window: {
    startLabel: string;
    endLabel: string;
  };
  sourceCount: number;
  messageCount: number;
  chunkCount?: number;
}

interface DigestResponse {
  key: string;
  digest: ResearchDigest | null;
}

async function fetcher(url: string): Promise<DigestResponse> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function hasDigestContent(digest: ResearchDigest | null | undefined): digest is ResearchDigest {
  return typeof digest?.content === "string" && digest.content.trim().length > 0;
}

function formatGeneratedAt(iso: string): string {
  return new Date(iso).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function ResearchDigestPanel() {
  const { data, error, isLoading } = useSWR<DigestResponse>(
    "/api/research/digest",
    fetcher,
    { revalidateOnFocus: false },
  );
  const digest = hasDigestContent(data?.digest) ? data.digest : null;

  return (
    <Card className="mb-8 overflow-hidden border-slate-200 shadow-sm">
      <CardHeader className="border-b border-slate-200 bg-[linear-gradient(135deg,#f8fafc_0%,#ffffff_46%,#fef7ed_100%)] pb-4 pt-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-primary">
              <BarChart3 className="h-4 w-4" />
              24h Research Brief
            </div>
            <h2 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
              今日智库聚合：主线、催化与风险敞口
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              {digest
                ? "按过去 24 小时智库信源滚动生成，聚合卖方研报、机构点评和产业链线索，每 3 小时更新一次，兼顾研究时效与 LLM token 成本。"
                : "后台每 3 小时刷新过去 24 小时智库频道内容，生成前先展示最新信源脉络。"}
            </p>
          </div>
          <div className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md border border-primary/25 bg-white/80 px-3.5 text-sm font-medium text-primary shadow-sm">
            <Clock className="h-4 w-4" />
            每 3 小时滚动刷新
          </div>
        </div>
        {digest && (
          <div className="mt-4 grid gap-2 text-xs sm:grid-cols-3">
            <div className="rounded-md border border-border/70 bg-white/75 px-3 py-2">
              <span className="text-muted-foreground">覆盖窗口</span>
              <div className="mt-1 truncate font-medium text-foreground">
                {digest.window.startLabel} - {digest.window.endLabel}
              </div>
            </div>
            <div className="rounded-md border border-border/70 bg-white/75 px-3 py-2">
              <span className="text-muted-foreground">信源密度</span>
              <div className="mt-1 font-medium text-foreground">
                {digest.sourceCount} 个频道 / {digest.messageCount} 条材料
              </div>
            </div>
            <div className="rounded-md border border-border/70 bg-white/75 px-3 py-2">
              <span className="text-muted-foreground">处理方式</span>
              <div className="mt-1 font-medium text-foreground">
                {digest.chunkCount ?? 1} 个分块 · {digest.model}
              </div>
            </div>
          </div>
        )}
      </CardHeader>
      <CardContent className="bg-[linear-gradient(180deg,#ffffff_0%,#f8fafc_100%)] pt-0">
        {isLoading ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在读取 24h 智库摘要
          </div>
        ) : error ? (
          <p className="py-6 text-sm text-muted-foreground">暂时无法读取智库聚合</p>
        ) : digest ? (
          <div className="space-y-4 py-4">
            <div className="flex items-center gap-2 border-b border-border/70 pb-3 text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              <FileText className="h-3.5 w-3.5" />
              Research Memo
            </div>
            <div className="border border-slate-200 bg-white/90 px-4 py-5 shadow-sm sm:px-5">
              <BriefRenderer content={digest.content} />
            </div>
            <p className="text-[11px] text-muted-foreground">
              生成于 {formatGeneratedAt(digest.generatedAt)}
            </p>
          </div>
        ) : (
          <div className="rounded-md border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
            今日尚未生成智库聚合，可先查看下方 24 小时信源脉络。
          </div>
        )}
      </CardContent>
    </Card>
  );
}
