"use client";

import useSWR from "swr";
import { Clock, Loader2, Sparkles } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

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
    <Card className="mb-8 overflow-hidden border-primary/20">
      <CardHeader className="pb-3 pt-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-primary">
              <Sparkles className="h-4 w-4" />
              今日智库聚合
            </div>
            <p className="text-xs text-muted-foreground">
              {digest
                ? `${digest.window.startLabel} ~ ${digest.window.endLabel} · ${digest.sourceCount} 个信源 · ${digest.messageCount} 条消息 · ${digest.chunkCount ?? 1} 个分块`
                : "后台每日 08:00 汇总上一个交易日至当前时间点的智库频道内容。"}
            </p>
          </div>
          <div className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-primary/25 bg-primary/5 px-3.5 text-sm font-medium text-primary">
            <Clock className="h-4 w-4" />
            后台每日 08:00 更新
          </div>
        </div>
      </CardHeader>
      <CardContent className="pt-0">
        {isLoading ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            加载中
          </div>
        ) : error ? (
          <p className="py-6 text-sm text-muted-foreground">暂时无法读取智库聚合</p>
        ) : digest ? (
          <div className="space-y-3">
            <div className="whitespace-pre-wrap rounded-md bg-paper px-4 py-4 text-sm leading-relaxed text-ink">
              {digest.content}
            </div>
            <p className="text-[11px] text-muted-foreground">
              生成于 {formatGeneratedAt(digest.generatedAt)}
            </p>
          </div>
        ) : (
          <div className="rounded-md border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
            今日尚未生成智库聚合，请等待后台任务完成。
          </div>
        )}
      </CardContent>
    </Card>
  );
}
