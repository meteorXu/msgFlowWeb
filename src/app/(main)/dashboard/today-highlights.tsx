"use client";

import Link from "next/link";
import useSWR from "swr";
import { Loader2, Sparkles, ChevronRight, ExternalLink } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { jitterFetch, sleep, jitterMs } from "@/lib/jitterFetch";
import { trackAction } from "@/lib/track";

interface Highlight {
  messageId: string;
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  content: string;
  createdAt: string;
  marker: string;
}

const swrFetcher = async (url: string) => {
  await sleep(jitterMs(0, 1500));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
};

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60_000);
  if (m < 1) return "刚刚";
  if (m < 60) return `${m} 分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.floor(h / 24)} 天前`;
}

export default function TodayHighlights() {
  const { data, isLoading } = useSWR<{ items: Highlight[] }>(
    "/api/dashboard/highlights?limit=5",
    swrFetcher,
    {
      refreshInterval: 60_000,
      revalidateOnFocus: true,
      dedupingInterval: 5_000,
    },
  );

  const items = data?.items ?? [];
  const empty = !isLoading && items.length === 0;

  return (
    <Card className="p-6">
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-amber-500" />
          <h2 className="text-lg font-semibold text-gray-900">今日必看</h2>
          <Badge variant="secondary" className="text-[10px]">
            KOL 复盘标记
          </Badge>
        </div>
        <Link
          href="/brief/today"
          className="text-sm text-sky-600 hover:text-sky-700 flex items-center gap-1"
        >
          早盘一页纸
          <ChevronRight className="w-3 h-3" />
        </Link>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
        </div>
      ) : empty ? (
        <div className="text-center py-12">
          <div className="w-14 h-14 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <Sparkles className="w-7 h-7 text-gray-400" />
          </div>
          <h3 className="text-base font-medium text-gray-900 mb-1">暂无标记词命中</h3>
          <p className="text-sm text-gray-500">
            来自 复盘哥 / 小猎豹 / 大成路 的晚间复盘会出现在这里
          </p>
          <Link
            href="/zhibojian"
            className="inline-flex items-center justify-center gap-1 mt-4 h-7 px-2.5 text-sm rounded-md border border-border bg-background hover:bg-muted transition-colors"
          >
            去直播间看看
            <ExternalLink className="w-3 h-3" />
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((h) => (
            <Link
              key={h.messageId}
              href={`/content/${h.channelId}`}
              onClick={() => trackAction("dashboard_highlight_click", { channelId: h.channelId, marker: h.marker })}
              className="block group p-3 rounded-lg border border-gray-200 hover:border-sky-300 hover:bg-sky-50/50 transition-colors"
            >
              <div className="flex items-center gap-2 mb-1.5">
                <span className="text-base">{h.channelIcon || "📢"}</span>
                <span className="text-sm font-medium text-gray-900">{h.channelName}</span>
                <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                  {h.marker}
                </Badge>
                <span className="text-xs text-gray-400 ml-auto">{timeAgo(h.createdAt)}</span>
              </div>
              <p className="text-sm text-gray-700 line-clamp-2 group-hover:text-gray-900">
                {h.content}
              </p>
            </Link>
          ))}
        </div>
      )}
    </Card>
  );
}
