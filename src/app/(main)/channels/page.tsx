"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  Check,
  ArrowRight,
} from "lucide-react";
import { trackAction } from "@/lib/track";

interface Channel {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  monthlyCost: number;
  isActive: boolean;
  subscriberCount?: number;
  latestMessageAt?: string | null;
}

interface Subscription {
  channelId: string;
  expiresAt: string | null;
}

const TODAY = new Date();
const VOLUME_NO = `Vol. ${String(TODAY.getFullYear()).slice(-2)} · No. ${Math.floor(
  (TODAY.getTime() - new Date(TODAY.getFullYear(), 0, 0).getTime()) / 86400000
)}`;
const ISSUE_DATE = TODAY.toLocaleDateString("zh-CN", {
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "long",
});

export default function ChannelsPage() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [subscribing, setSubscribing] = useState<string | null>(null);
  const [userPoints, setUserPoints] = useState(0);

  useEffect(() => {
    fetchData();
  }, []);

  async function fetchData() {
    try {
      const [channelsRes, subscribedRes, userRes] = await Promise.all([
        fetch("/api/channels"),
        fetch("/api/channels/subscribed"),
        fetch("/api/user/points"),
      ]);

      if (channelsRes.ok) {
        const data = await channelsRes.json();
        setChannels(data);
      }
      if (subscribedRes.ok) {
        const data = await subscribedRes.json();
        setSubscriptions(data);
      }
      if (userRes.ok) {
        const data = await userRes.json();
        setUserPoints(data.points);
      }
    } catch (error) {
      console.error("Failed to fetch data:", error);
    } finally {
      setLoading(false);
    }
  }

  async function handleSubscribe(channelId: string, cost: number) {
    const subscribed = isSubscribed(channelId);
    const channelName = channels.find((c) => c.id === channelId)?.name || "";

    if (subscribed) {
      if (!confirm("确定要取消订阅该频道吗？")) return;
      setSubscribing(channelId);
      try {
        const res = await fetch("/api/channels/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channelId }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.refundAmount > 0) {
            toast.success(`已取消订阅，退款 ${data.refundAmount} 积分`);
          } else {
            toast.success("已取消订阅");
          }
          trackAction("unsubscribe", { channelId, channelName, refund: data.refundAmount ?? 0 });
          await fetchData();
        } else {
          toast.error("取消订阅失败");
        }
      } catch {
        toast.error("发生错误");
      } finally {
        setSubscribing(null);
      }
      return;
    }

    if (userPoints < cost) {
      toast.error("积分不足");
      return;
    }

    setSubscribing(channelId);
    try {
      const res = await fetch("/api/channels/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelId }),
      });

      if (res.ok) {
        toast.success("订阅成功！");
        trackAction("subscribe", { channelId, channelName, cost });
        fetchData();
      } else {
        const data = await res.json();
        toast.error(data.error || "订阅失败");
      }
    } catch {
      toast.error("发生错误");
    } finally {
      setSubscribing(null);
    }
  }

  function isSubscribed(channelId: string) {
    return subscriptions.some((s) => s.channelId === channelId);
  }

  function formatMetaDate(iso: string | null | undefined): string {
    if (!iso) return "—";
    const d = new Date(iso);
    return d.toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="flex flex-col items-center gap-4">
          <div className="w-8 h-8 border-2 border-gray-200 border-t-gray-500 rounded-full animate-spin" />
          <p className="text-sm text-gray-500">加载中...</p>
        </div>
      </div>
    );
  }

  const subscribedCount = subscriptions.length;
  const activeCount = channels.filter((c) => c.isActive).length;

  return (
    <div className="w-full bg-paper text-ink">
      {/* ============ MASTHEAD ============ */}
      <header className="border-b-2 border-ink pb-4 mb-6">
        <div className="flex items-end justify-between mb-3">
          <div className="flex items-baseline gap-3">
            <span className="text-ft-red font-display italic text-2xl font-black leading-none">
              The
            </span>
            <h1 className="font-serif-cn text-5xl md:text-6xl font-black tracking-tight leading-none">
              海鲸 · Whale
            </h1>
            <span className="font-display italic text-ft-red text-2xl font-black leading-none">
              Times
            </span>
          </div>
          <div className="text-right hidden sm:block">
            <p className="font-serif-cn text-xs text-ink-mute">{ISSUE_DATE}</p>
            <p className="font-mono text-[10px] tracking-widest text-ink-pale uppercase mt-0.5">
              {VOLUME_NO}
            </p>
          </div>
        </div>

        {/* strapline under masthead */}
        <div className="flex items-center justify-between border-t border-b border-ink py-2">
          <p className="font-serif-cn text-sm text-ink-soft">
            精选大V内容，第一时间获取有价值信息
          </p>
          <p className="font-mono text-[11px] text-ink-mute uppercase tracking-wider">
            Channels · 探索 · 订阅
          </p>
        </div>
      </header>

      {/* ============ POINTS RIBBON (editorial-style dateline) ============ */}
      <section className="mb-10 grid grid-cols-1 md:grid-cols-3 border-y border-ink divide-y md:divide-y-0 md:divide-x divide-ink">
        <div className="py-5 md:py-6 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">
            My Points · 积分余额
          </p>
          <p className="font-display text-4xl md:text-5xl font-black leading-none">
            {userPoints.toLocaleString()}
          </p>
          <p className="font-serif-cn text-xs text-ink-mute mt-2">点 / points</p>
        </div>
        <div className="py-5 md:py-6 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">
            Subscribed · 已订阅
          </p>
          <p className="font-display text-4xl md:text-5xl font-black leading-none">
            {subscribedCount}
            <span className="font-serif-cn text-lg font-normal text-ink-mute ml-1">
              / {channels.length}
            </span>
          </p>
          <p className="font-serif-cn text-xs text-ink-mute mt-2">个频道 / channels</p>
        </div>
        <div className="py-5 md:py-6 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">
            Active · 活跃
          </p>
          <p className="font-display text-4xl md:text-5xl font-black leading-none text-ft-red">
            {activeCount}
            <span className="font-serif-cn text-lg font-normal text-ink-mute ml-1">
              个
            </span>
          </p>
          <p className="font-serif-cn text-xs text-ink-mute mt-2">本时段在更新</p>
        </div>
      </section>

      {/* ============ SECTION HEAD ============ */}
      <div className="flex items-baseline justify-between mb-6">
        <h2 className="font-serif-cn text-2xl md:text-3xl font-bold">
          频道 · Channels
        </h2>
        <p className="font-mono text-[11px] text-ink-mute uppercase tracking-wider">
          Updated · {formatMetaDate(new Date().toISOString())}
        </p>
      </div>

      {/* ============ EMPTY ============ */}
      {channels.length === 0 && (
        <div className="border border-ink py-20 text-center">
          <p className="font-display italic text-3xl text-ink-mute mb-2">No Content</p>
          <p className="font-serif-cn text-sm text-ink-mute">
            暂时没有可订阅的频道，请稍后再试
          </p>
        </div>
      )}

      {/* ============ CHANNEL LIST — newspaper-style rows ============ */}
      <div className="border-t border-ink">
        {channels.map((channel, idx) => {
          const subscribed = isSubscribed(channel.id);
          const num = String(idx + 1).padStart(2, "0");
          return (
            <article
              key={channel.id}
              className={`group relative border-b border-ink/15 transition-colors ${
                subscribed ? "bg-paper-tint" : "bg-paper"
              } hover:bg-paper-tint`}
            >
              {/* thin red rule on subscribed items — the FT "subscribed" signal */}
              {subscribed && (
                <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-ft-red" />
              )}

              <div className="grid grid-cols-12 gap-4 py-6 px-1 md:px-4">
                {/* Number */}
                <div className="col-span-2 md:col-span-1 flex md:block items-start">
                  <span className="font-display italic text-3xl md:text-5xl font-black text-ink leading-none">
                    {num}
                  </span>
                </div>

                {/* Main column */}
                <div className="col-span-10 md:col-span-7">
                  <div className="flex items-baseline gap-3 mb-1.5 flex-wrap">
                    <h3 className="font-serif-cn text-xl md:text-2xl font-bold text-ink leading-tight">
                      {channel.name}
                    </h3>
                    {subscribed && (
                      <span className="font-mono text-[10px] uppercase tracking-widest text-ft-red font-semibold flex items-center gap-1">
                        <Check className="w-3 h-3" strokeWidth={3} />
                        Subscribed
                      </span>
                    )}
                    {!channel.isActive && (
                      <span className="font-mono text-[10px] uppercase tracking-widest text-ink-mute border border-ink-mute/40 px-1.5 py-0.5">
                        Inactive
                      </span>
                    )}
                  </div>
                  <p className="font-serif-cn text-sm text-ink-soft leading-relaxed line-clamp-2 max-w-2xl">
                    {channel.description || "暂无描述"}
                  </p>
                </div>

                {/* Stats column */}
                <div className="col-span-6 md:col-span-2 flex flex-col gap-1.5 md:border-l md:border-ink/15 md:pl-4">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">
                    Subscribers
                  </p>
                  <p className="font-mono text-lg font-bold text-ink tabular-nums">
                    {channel.subscriberCount?.toLocaleString() || 0}
                  </p>
                  <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute mt-2">
                    Last Update
                  </p>
                  <p className="font-mono text-xs text-ink-soft tabular-nums">
                    {formatMetaDate(channel.latestMessageAt)}
                  </p>
                </div>

                {/* Price + Action column */}
                <div className="col-span-6 md:col-span-2 flex flex-col items-stretch justify-between gap-3">
                  <div className="text-left md:text-right">
                    <p className="font-display text-3xl font-black leading-none text-ink">
                      {channel.monthlyCost}
                    </p>
                    <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute mt-1">
                      积分 / 月
                    </p>
                  </div>
                  <Button
                    onClick={() => handleSubscribe(channel.id, channel.monthlyCost)}
                    disabled={subscribing === channel.id || !channel.isActive}
                    className={`h-9 text-xs font-mono uppercase tracking-widest font-semibold rounded-none border ${
                      subscribed
                        ? "bg-paper border-ft-red text-ft-red hover:bg-ft-red hover:text-paper"
                        : "bg-ink border-ink text-paper hover:bg-ink-soft"
                    }`}
                  >
                    {subscribed ? (
                      <>
                        Unsubscribe
                      </>
                    ) : subscribing === channel.id ? (
                      "处理中"
                    ) : userPoints < channel.monthlyCost ? (
                      "积分不足"
                    ) : (
                      <>
                        Subscribe
                        <ArrowRight className="w-3 h-3" />
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {/* ============ FOOT ============ */}
      <footer className="mt-12 pt-4 border-t border-ink flex items-baseline justify-between flex-wrap gap-2">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
          © 海鲸 · Whale · 与顶级私募同频
        </p>
        <p className="font-display italic text-xs text-ink-mute">
          All the news that fits the feed.
        </p>
      </footer>
    </div>
  );
}
