"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LinkifiedText } from "@/components/linkified-text";
import { ExternalLink, MessageSquare, ArrowLeft, TrendingUp, Loader2, LineChart } from "lucide-react";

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

  const [channel, setChannel] = useState<Channel | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"messages" | "thesis" | "performance">("messages");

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

  useEffect(() => {
    if (!targetMessageId || loading) return;
    const el = document.getElementById(`message-${targetMessageId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [loading, messages, targetMessageId]);

  function isSubscribed(channelId: string) {
    return subscriptions.some((s) => s.channelId === channelId);
  }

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
        {!isSubscribed(channel.id) && (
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

      {tab === "messages" ? (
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
                    <span className="text-xs text-gray-400 whitespace-nowrap">
                      {new Date(msg.createdAt).toLocaleString("zh-CN")}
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
      ) : (
        <PerformancePanel channelId={channelId} />
      )}
    </div>
  );
}

// -------- Performance Tab --------

interface PaperWindow {
  windowDays: number;
  trades: number;
  wins: number;
  winRate: number | null;
  profitFactor: number | null;
  expectancy: number | null;
  maxDrawdown: number | null;
  totalPnl: number;
  orphanSells: number;
  rankable: boolean;
  rank: number | null;
  updatedAt: string | null;
}

interface PaperScoreboardResponse {
  channelId: string;
  windows: PaperWindow[];
}

function formatPaperPnl(value: number): string {
  if (!Number.isFinite(value)) return "-";
  const sign = value > 0 ? "+" : "";
  return `${sign}${Math.round(value).toLocaleString("zh-CN")}`;
}

function formatPaperPct(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return `${(value * 100).toFixed(1)}%`;
}

function formatPaperRatio(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return value.toFixed(2);
}

function PerformancePanel({ channelId }: { channelId: string }) {
  const [data, setData] = useState<PaperScoreboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setLoading(true);
    setFailed(false);
    (async () => {
      try {
        const res = await fetch(
          `/api/paper/scoreboard?channelId=${encodeURIComponent(channelId)}`,
          { signal: controller.signal },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rows: PaperScoreboardResponse[] = await res.json();
        if (!controller.signal.aborted) setData(rows[0] ?? null);
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error("paper scoreboard fetch failed:", error);
          setFailed(true);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [channelId]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
      </div>
    );
  }

  if (failed) {
    return (
      <Card className="p-12 text-center">
        <LineChart className="w-8 h-8 text-gray-300 mx-auto mb-3" />
        <h3 className="text-base font-medium text-gray-900 mb-1">战绩加载失败</h3>
        <p className="text-sm text-gray-500">模拟盘评分暂时不可用，稍后再试</p>
      </Card>
    );
  }

  const windows = data?.windows ?? [];
  const hasAnyTrades = windows.some((item) => item.trades > 0);
  if (!hasAnyTrades) {
    return (
      <Card className="p-12 text-center">
        <div className="w-14 h-14 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
          <LineChart className="w-7 h-7 text-gray-400" />
        </div>
        <h3 className="text-base font-medium text-gray-900 mb-1">暂无模拟盘成交</h3>
        <p className="text-sm text-gray-500">
          该信源近 90 天没有可执行的买卖信号，或尚未完成首次回放
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-sky-100 bg-sky-50/60 p-4 text-sm text-sky-900">
        每频道独立虚拟账户，初始资金 200 万元；单笔目标 10 万元、单股票不超过总资产 30%。
        成交价取信号之后第一根 5 分钟 K 线开盘价；无持仓卖出不计盈亏，单独计数。
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {windows.map((item) => (
          <Card key={item.windowDays} className="p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold text-gray-900">{item.windowDays} 天战绩</h3>
                <p className="text-xs text-gray-500">
                  {item.updatedAt
                    ? `更新于 ${new Date(item.updatedAt).toLocaleString("zh-CN")}`
                    : "尚无评分"}
                </p>
              </div>
              <Badge variant={item.rankable ? "default" : "secondary"}>
                {item.rankable && item.rank ? `第 ${item.rank} 名` : "样本不足，暂不排名"}
              </Badge>
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <Metric label="平仓笔数" value={`${item.trades} 笔`} />
              <Metric label="胜率" value={formatPaperPct(item.winRate)} />
              <Metric
                label="已实现盈亏"
                value={formatPaperPnl(item.totalPnl)}
                tone={item.totalPnl > 0 ? "up" : item.totalPnl < 0 ? "down" : "flat"}
              />
              <Metric label="盈亏比" value={formatPaperRatio(item.profitFactor)} />
              <Metric label="单笔期望" value={formatPaperPnl(item.expectancy ?? 0)} />
              <Metric label="最大回撤" value={formatPaperPct(item.maxDrawdown)} />
              <Metric label="无持仓卖出" value={`${item.orphanSells} 次`} />
              <Metric label="盈利笔数" value={`${item.wins} 笔`} />
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

function Metric({
  label,
  value,
  tone = "flat",
}: {
  label: string;
  value: string;
  tone?: "up" | "down" | "flat";
}) {
  const toneClass =
    tone === "up" ? "text-rose-600" : tone === "down" ? "text-emerald-700" : "text-gray-900";
  return (
    <div className="rounded-lg border border-gray-100 bg-gray-50/70 px-3 py-2">
      <p className="text-xs text-gray-500">{label}</p>
      <p className={`mt-0.5 font-semibold tabular-nums ${toneClass}`}>{value}</p>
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
