"use client";

import { useState } from "react";
import useSWR from "swr";
import { Loader2, RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";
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
}

interface DigestResponse {
  key: string;
  digest: ResearchDigest | null;
  ok?: boolean;
  error?: string;
  regenerated?: boolean;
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
  const { data, error, isLoading, mutate } = useSWR<DigestResponse>(
    "/api/research/digest",
    fetcher,
    { revalidateOnFocus: false },
  );
  const [generating, setGenerating] = useState(false);

  async function generate(force: boolean) {
    if (generating) return;
    setGenerating(true);
    try {
      const res = await fetch(`/api/research/digest${force ? "?force=1" : ""}`, {
        method: "POST",
      });
      const json = (await res.json()) as DigestResponse;
      if (!res.ok || !hasDigestContent(json.digest)) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      await mutate(json, { revalidate: false });
      toast.success(force ? "智库聚合已刷新" : "智库聚合已生成");
    } catch (error) {
      console.error("research digest generation failed:", error);
      toast.error("生成失败，请稍后重试");
    } finally {
      setGenerating(false);
    }
  }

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
                ? `${digest.window.startLabel} ~ ${digest.window.endLabel} · ${digest.sourceCount} 个信源 · ${digest.messageCount} 条消息`
                : "读取近 36 小时智库消息，由 LLM 压缩成主线、机会、风险和跟踪清单。"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => generate(Boolean(digest))}
            disabled={generating || isLoading}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
          >
            {generating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            {digest ? "刷新聚合" : "生成聚合"}
          </button>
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
            今日尚未生成智库聚合。
          </div>
        )}
      </CardContent>
    </Card>
  );
}
