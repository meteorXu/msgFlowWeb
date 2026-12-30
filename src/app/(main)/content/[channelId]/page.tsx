"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LinkifiedText } from "@/components/linkified-text";
import { PaperPerformancePanel } from "@/components/paper-performance-panel";
import {
  OverrideMenu,
  type OverrideTargetChoicePayload,
} from "@/components/report-kit";
import type { OverrideKind } from "@/lib/signal-actions";
import Link from "next/link";
import { ExternalLink, MessageSquare, ArrowLeft, TrendingUp, Loader2, LineChart, CheckCircle2, Lock } from "lucide-react";

interface Channel {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  monthlyCost: number;
}

interface Message {
  id: string;
  content: string | null;
  images: string | null;
  createdAt: string;
  feishuMsgId: string;
  links?: { id: string; url: string; urlType: string; fetchStatus: string }[];
}

interface Subscription {
  channelId: string;
  expiresAt: string | null;
}

export default function ContentPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const channelId = params.channelId as string;
  const targetMessageId = searchParams.get("messageId");
  const requestedTab = searchParams.get("tab");

  const [channel, setChannel] = useState<Channel | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"messages" | "thesis" | "performance" | "signals">(() =>
    requestedTab === "performance" || requestedTab === "thesis" || requestedTab === "signals"
      ? requestedTab
      : "messages",
  );
  const [isAdmin, setIsAdmin] = useState(false);
  const [overrides, setOverrides] = useState<Map<string, OverrideKind>>(new Map());
  const [pendingOverride, setPendingOverride] = useState<string | null>(null);
  const [overrideError, setOverrideError] = useState<string | null>(null);

  // The override affordance depends on the session role alone, so it loads on
  // its own and is not coupled to the message fetch (which can re-run and
  // briefly remount the panel while the tab is open).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/auth/session", { cache: "no-store" });
        if (!res.ok) return;
        const session = await res.json();
        if (!cancelled) setIsAdmin(session?.user?.role === "admin");
      } catch {
        // Not signed in or the read failed; the entry stays hidden.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const fetchData = useCallback(async () => {
    try {
      const [channelRes, subscribedRes, contentRes] = await Promise.all([
        fetch(`/api/channels/${channelId}`),
        fetch("/api/channels/subscribed"),
        fetch(
          `/api/content/${channelId}?includeOcr=1${
            targetMessageId ? `&messageId=${encodeURIComponent(targetMessageId)}` : ""
          }`,
        ),
      ]);

      if (channelRes.ok) {
        const data = await channelRes.json();
        setChannel(data);
      }

      if (subscribedRes.ok) {
        const data = await subscribedRes.json();
        setSubscriptions(data);
      }

      if (contentRes.ok) {
        const data = await contentRes.json();
        setMessages(data.messages || []);
      }
    } catch (error) {
      console.error("Failed to fetch data:", error);
    } finally {
      setLoading(false);
    }
  }, [channelId, targetMessageId]);

  useEffect(() => {
    if (!channelId) return;
    const timer = window.setTimeout(() => {
      void fetchData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [channelId, fetchData]);

  const OVERRIDE_OPTIONS: { kind: OverrideKind; label: string }[] = [
    { kind: "buy", label: "买入" },
    { kind: "sell", label: "卖出" },
    { kind: "watch", label: "关注" },
    { kind: "position", label: "持仓" },
    { kind: "board", label: "板异动" },
    { kind: "experience", label: "个人经验" },
    { kind: "research", label: "研报" },
    { kind: "plan", label: "盘前计划" },
    { kind: "review", label: "复盘" },
    { kind: "noise", label: "噪音" },
  ];

  const applyOverride = async (
    messageId: string,
    kind: OverrideKind,
    targets?: OverrideTargetChoicePayload,
  ) => {
    setPendingOverride(messageId);
    setOverrideError(null);
    try {
      const res = await fetch("/api/channel/signal-overrides", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId, kind, ...targets }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `改判失败（${res.status}）`);
      }
      setOverrides((prev) => {
        const next = new Map(prev);
        next.set(messageId, kind);
        return next;
      });
      await fetchData();
    } catch (error) {
      setOverrideError(error instanceof Error ? error.message : "改判失败");
    } finally {
      setPendingOverride(null);
    }
  };

  const revertOverride = async (messageId: string) => {
    setPendingOverride(messageId);
    setOverrideError(null);
    try {
      const res = await fetch(
        `/api/channel/signal-overrides?messageId=${encodeURIComponent(messageId)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error(`撤销失败（${res.status}）`);
      setOverrides((prev) => {
        const next = new Map(prev);
        next.delete(messageId);
        return next;
      });
      await fetchData();
    } catch (error) {
      setOverrideError(error instanceof Error ? error.message : "撤销失败");
    } finally {
      setPendingOverride(null);
    }
  };


  useEffect(() => {
    if (!targetMessageId || loading) return;
    const el = document.getElementById(`message-${targetMessageId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [loading, messages, targetMessageId]);

  function isSubscribed(channelId: string) {
    return subscriptions.some((s) => s.channelId === channelId);
  }

  const subscribed = channel ? isSubscribed(channel.id) : false;

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
          <p className="text-gray-500">加载中...</p>
        </div>
      </div>
    );
  }

  if (!channel) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <h2 className="text-lg font-medium text-gray-900 mb-2">频道不存在</h2>
          <Button onClick={() => router.back()}>返回</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="sm" onClick={() => router.back()}>
          <ArrowLeft className="w-4 h-4 mr-1" />
          返回
        </Button>
        <div className="flex items-center gap-3 flex-1">
          <div className="w-12 h-12 bg-gray-100 rounded-xl flex items-center justify-center text-2xl">
            {channel.icon || "📢"}
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">{channel.name}</h1>
            <p className="text-sm text-gray-500">{channel.description || "暂无描述"}</p>
          </div>
        </div>
        {!subscribed && (
          <Badge variant="secondary">未订阅</Badge>
        )}
      </div>

      {/* Tabs */}
      <div className="border-b border-gray-200">
        <nav className="flex gap-1" aria-label="tabs">
          <button
            type="button"
            onClick={() => setTab("messages")}
            aria-current={tab === "messages" ? "page" : undefined}
            className={`inline-flex items-center gap-1.5 px-4 h-10 text-sm font-medium border-b-2 transition-colors ${
              tab === "messages"
                ? "border-sky-600 text-sky-700"
                : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            信源快讯
          </button>
          <button
            type="button"
            onClick={() => setTab("thesis")}
            aria-current={tab === "thesis" ? "page" : undefined}
            className={`inline-flex items-center gap-1.5 px-4 h-10 text-sm font-medium border-b-2 transition-colors ${
              tab === "thesis"
                ? "border-sky-600 text-sky-700"
                : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
            }`}
          >
            <TrendingUp className="w-4 h-4" />
            近期核心标的
          </button>
          <button
            type="button"
            onClick={() => setTab("signals")}
            aria-current={tab === "signals" ? "page" : undefined}
            className={`inline-flex items-center gap-1.5 px-4 h-10 text-sm font-medium border-b-2 transition-colors ${
              tab === "signals"
                ? "border-sky-600 text-sky-700"
                : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            实盘信号
          </button>
          <button
            type="button"
            onClick={() => setTab("performance")}
            aria-current={tab === "performance" ? "page" : undefined}
            className={`inline-flex items-center gap-1.5 px-4 h-10 text-sm font-medium border-b-2 transition-colors ${
              tab === "performance"
                ? "border-sky-600 text-sky-700"
                : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
            }`}
          >
            <LineChart className="w-4 h-4" />
            模拟盘战绩
          </button>
        </nav>
      </div>

      {overrideError ? (
        <p className="rounded-lg border border-rose-100 bg-rose-50 px-4 py-2 text-sm text-rose-600">
          {overrideError}
        </p>
      ) : null}
      {!subscribed ? (
        <PaywallCard channel={channel} />
      ) : tab === "messages" ? (
        <>
      {/* Messages */}
      {messages.length === 0 ? (
        <Card className="p-12 text-center">
          <div className="w-14 h-14 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <MessageSquare className="w-7 h-7 text-gray-400" />
          </div>
          <h3 className="text-base font-medium text-gray-900 mb-1">暂无信源快讯</h3>
          <p className="text-sm text-gray-500">该策略信源暂时没有新的材料</p>
        </Card>
      ) : (
        <div className="space-y-4">
          {messages.map((msg) => (
            <Card
              key={msg.id}
              id={`message-${msg.id}`}
              className={`scroll-mt-24 p-4 transition-colors ${
                msg.id === targetMessageId ? "border-sky-400 bg-sky-50/70" : ""
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 bg-gray-100 rounded-lg flex items-center justify-center text-lg flex-shrink-0">
                  {channel.icon || "📢"}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-medium text-gray-900">{channel.name}</span>
                    <span className="flex items-center gap-2">
                      {isAdmin && (
                        <OverrideMenu
                          messageId={msg.id}
                          current={overrides.get(msg.id) ?? null}
                          options={OVERRIDE_OPTIONS}
                          onSet={(id, kind, targets) => {
                            void applyOverride(id, kind, targets);
                          }}
                          onClear={(id) => {
                            void revertOverride(id);
                          }}
                          disabled={pendingOverride === msg.id}
                        />
                      )}
                      <span className="text-xs text-gray-400 whitespace-nowrap">
                        {new Date(msg.createdAt).toLocaleString("zh-CN")}
                      </span>
                    </span>
                  </div>
                  <LinkifiedText
                    text={msg.content || "暂无内容"}
                    className="block text-sm text-gray-600"
                  />
                  {msg.links && msg.links.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {msg.links.map((link, index) => (
                        <a
                          key={link.id}
                          href={link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-sky-200 bg-sky-50 px-3 text-xs font-medium text-sky-800 transition-colors hover:border-sky-300 hover:bg-sky-100"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          {link.urlType === "docx" ? "研报原文" : `关联链接 ${index + 1}`}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
        </>
      ) : tab === "thesis" ? (
        <ThesisPanel channelId={channelId} />
      ) : tab === "signals" ? (
        <PaperPerformancePanel channelId={channelId} view="signals" isAdmin={isAdmin} />
      ) : (
        <PaperPerformancePanel channelId={channelId} isAdmin={isAdmin} />
      )}
    </div>
  );
}

// -------- Thesis Tab --------

interface StockMention {
  name: string;
  count: number;
  messages: { id: string; content: string; createdAt: string }[];
}

interface ThesisResult {
  channelId: string;
  channelName: string;
  windowDays: number;
  totalMessages: number;
  topStocks: StockMention[];
  generatedAt: string;
}

function ThesisPanel({ channelId }: { channelId: string }) {
  const [data, setData] = useState<ThesisResult | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/kol/${channelId}/thesis?days=7&top=10`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json: ThesisResult = await res.json();
        if (!cancelled) setData(json);
      } catch (e) {
        console.error("thesis fetch failed:", e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [channelId]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
      </div>
    );
  }

  if (!data || data.topStocks.length === 0) {
    return (
      <Card className="p-12 text-center">
        <div className="w-14 h-14 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
          <TrendingUp className="w-7 h-7 text-gray-400" />
        </div>
        <h3 className="text-base font-medium text-gray-900 mb-1">该 KOL 近期未提及具体标的</h3>
        <p className="text-sm text-gray-500">
          字典覆盖 2000+ A 股名称,若未出现说明确实没聊到具体股票
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <span>窗口:近 {data.windowDays} 天</span>
        <span>·</span>
        <span>共 {data.totalMessages.toLocaleString()} 条消息</span>
        <span>·</span>
        <span>Top {data.topStocks.length} 标的</span>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {data.topStocks.map((s) => (
          <Card key={s.name} className="p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-gray-900">{s.name}</span>
                <Badge variant="secondary" className="text-xs">
                  提及 {s.count} 次
                </Badge>
              </div>
            </div>
            <div className="space-y-2">
              {s.messages.map((m) => (
                <div key={m.id} className="text-sm text-gray-700 border-l-2 border-sky-200 pl-3 py-1">
                  <p className="line-clamp-3">{m.content}</p>
                  <p className="text-xs text-gray-400 mt-1">
                    {new Date(m.createdAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}
                  </p>
                </div>
              ))}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}


// -------- Paywall --------

function PaywallCard({ channel }: { channel: Channel }) {
  const annual = Math.round(channel.monthlyCost * 12 * 0.8);
  return (
    <Card className="p-10 text-center">
      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gray-100">
        <Lock className="h-7 w-7 text-gray-400" />
      </div>
      <h3 className="text-base font-medium text-gray-900">订阅后可见</h3>
      <p className="mx-auto mt-2 max-w-md text-sm text-gray-500">
        该频道的消息、近期核心标的、实盘信号和模拟盘战绩仅对订阅用户开放。
      </p>
      <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
        <Link href="/channels">
          <Button>去订阅（{channel.monthlyCost} 积分/月）</Button>
        </Link>
        <span className="text-xs text-gray-400">年付 {annual} 积分，享 8 折</span>
      </div>
    </Card>
  );
}
