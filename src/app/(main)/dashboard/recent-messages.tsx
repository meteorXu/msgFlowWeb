"use client";

import Link from "next/link";
import useSWR from "swr";
import { Loader2, MessageSquare, ChevronRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { jitterFetch, sleep, jitterMs } from "@/lib/jitterFetch";
import { trackAction } from "@/lib/track";

interface RecentMessage {
  id: string;
  content: string;
  createdAt: string;
  channelId: string;
  channel: { id: string; name: string; icon: string | null };
  firstImage: { imageKey: string; ocrText: string | null } | null;
}

// SWR fetcher with jitter to spread load across concurrent users.
const swrFetcher = async (url: string) => {
  await sleep(jitterMs(0, 1500));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
};

export default function RecentMessages() {
  const { data, isLoading } = useSWR<{ messages: RecentMessage[] }>(
    "/api/dashboard/recent?limit=5",
    swrFetcher,
    {
      refreshInterval: 20_000,         // poll every 20s — matches the zhibojian
      revalidateOnFocus: true,
      dedupingInterval: 3_000,
    }
  );

  const messages = data?.messages ?? [];
  const empty = !isLoading && messages.length === 0;

  return (
    <Card className="p-6">
      <div className="flex items-center justify-between mb-5">
        <h2 className="text-lg font-semibold text-gray-900">最新信源快讯</h2>
        <span className="font-mono text-[10px] text-ink-mute uppercase tracking-widest">
          live · 20s
        </span>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
        </div>
      ) : empty ? (
        <div className="text-center py-12">
          <div className="w-14 h-14 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <MessageSquare className="w-7 h-7 text-gray-400" />
          </div>
          <h3 className="text-base font-medium text-gray-900 mb-1">暂无信源快讯</h3>
          <p className="text-sm text-gray-500 mb-4">接入策略信源后即可查看最新盯盘线索</p>
          <Link href="/channels">
            <Button size="sm">接入信源</Button>
          </Link>
        </div>
      ) : (
        <div className="space-y-1">
          {messages.map((msg) => (
            <Link
              key={msg.id}
              href={`/zhibojian?channelId=${msg.channelId}`}
              onClick={() => trackAction("open_recent_message", {
                messageId: msg.id,
                channelId: msg.channelId,
                channelName: msg.channel.name,
              })}
              className="flex items-start gap-4 p-3 rounded-lg hover:bg-gray-50 transition-colors"
            >
              <div className="w-10 h-10 bg-gray-100 rounded-lg flex items-center justify-center text-lg flex-shrink-0">
                {msg.channel.icon || "📢"}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <span className="font-medium text-sm text-gray-900 truncate">
                    {msg.channel.name}
                  </span>
                  <span className="text-xs text-gray-400 whitespace-nowrap">
                    {new Date(msg.createdAt).toLocaleString("zh-CN", {
                      month: "2-digit",
                      day: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                <p className="text-sm text-gray-500 truncate">
                  {msg.content || (msg.firstImage?.ocrText ?? "[图片]")}
                </p>
              </div>
              <ChevronRight className="w-4 h-4 text-gray-400 flex-shrink-0" />
            </Link>
          ))}
        </div>
      )}
    </Card>
  );
}
