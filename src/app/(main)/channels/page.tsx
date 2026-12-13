"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
} from "@/components/ui/card";
import { toast } from "sonner";
import {
  Check,
  ArrowRight,
  Sparkles,
  Activity,
  Flame,
  Search,
  Target,
  TrendingUp,
} from "lucide-react";
import { trackAction } from "@/lib/track";
import { ChannelNameSearch } from "@/components/channel-name-search";
import { createChannelNameMatcher } from "@/lib/channel-name-filter";

interface Channel {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  monthlyCost: number;
  isActive: boolean;
  latestMessageAt?: string | null;
  investmentStyle?: string | null;
}

interface PaperScoreboardWindow {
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

interface PaperScoreboardRow {
  channelId: string;
  name: string;
  icon: string | null;
  windows: PaperScoreboardWindow[];
}

interface Subscription {
  channelId: string;
  subscribedAt: string;
  expiresAt: string | null;
  billingCycle: "monthly" | "annual" | "lifetime";
  membershipLabel: string;
}

type BillingCycle = "monthly" | "annual";

const INVESTMENT_STYLE_TONES = [
  {
    match: /短线|游资|打板|接力/,
    surface: "bg-orange-50/80 text-ink-soft",
    icon: TrendingUp,
  },
  {
    match: /价值|基本面|中长线|长线/,
    surface: "bg-emerald-50/80 text-ink-soft",
    icon: TrendingUp,
  },
  {
    match: /题材|板块|轮动|趋势/,
    surface: "bg-amber-50/80 text-ink-soft",
    icon: Flame,
  },
  {
    match: /宏观|策略|研究/,
    surface: "bg-sky-50/80 text-ink-soft",
    icon: Activity,
  },
  {
    match: /量化|情绪|资金/,
    surface: "bg-violet-50/80 text-ink-soft",
    icon: Sparkles,
  },
] as const;

const DEFAULT_STYLE_TONE = {
  surface: "bg-ink/[0.045] text-ink-soft",
  icon: Activity,
};

const PALETTES = [
  { text: "text-rose-700" },
  { text: "text-amber-700" },
  { text: "text-emerald-700" },
  { text: "text-sky-700" },
  { text: "text-violet-700" },
  { text: "text-indigo-700" },
  { text: "text-pink-700" },
  { text: "text-teal-700" },
];

function pickPalette(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PALETTES[h % PALETTES.length];
}

function getAnnualCost(monthlyCost: number): number {
  return Math.floor(monthlyCost * 12 * 0.8);
}

export default function ChannelsPage() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [subscribing, setSubscribing] = useState<string | null>(null);
  const [userPoints, setUserPoints] = useState(0);
  const [scoreboard, setScoreboard] = useState<Record<string, PaperScoreboardRow>>({});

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
      // Performance is a best-effort overlay: a scoreboard failure must never
      // block the channel list or subscription flow.
      fetch("/api/paper/scoreboard")
        .then((res) => (res.ok ? res.json() : []))
        .then((rows: PaperScoreboardRow[]) => {
          setScoreboard(Object.fromEntries(rows.map((row) => [row.channelId, row])));
        })
        .catch(() => undefined);
    } catch (error) {
      console.error("Failed to fetch data:", error);
    } finally {
      setLoading(false);
    }
  }

  async function handleSubscribe(channelId: string, cost: number, billingCycle: BillingCycle = "monthly") {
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

    const actualCost = billingCycle === "annual" ? getAnnualCost(cost) : cost;
    if (userPoints < actualCost) {
      toast.error("积分不足，请联系 103451559@qq.com");
      return;
    }

    setSubscribing(channelId);
    try {
      const res = await fetch("/api/channels/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelId, billingCycle }),
      });

      if (res.ok) {
        const data = await res.json();
        toast.success(billingCycle === "annual" ? "年度订阅成功，已享 8 折" : "订阅成功！");
        trackAction("subscribe", {
          channelId,
          channelName,
          cost: data.cost ?? actualCost,
          billingCycle,
        });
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
    return subscribedIds.has(channelId);
  }

  function getMembershipLabel(channelId: string) {
    return subscriptions.find((s) => s.channelId === channelId)?.membershipLabel ?? "已订阅";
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

  const subscribedCount = subscriptions.length;

  // 已订阅的频道 id —— 过滤「仅看未订阅」要用。
  const subscribedIds = useMemo(
    () => new Set(subscriptions.map((s) => s.channelId)),
    [subscriptions],
  );

  const featured = useMemo(() => {
    return channels.find((c) => subscribedIds.has(c.id)) || channels[0];
  }, [channels, subscribedIds]);

  // 频道名搜索：纯客户端过滤（频道列表已在内存中），输入即出结果。
  const [channelQuery, setChannelQuery] = useState("");
  const matchChannelName = useMemo(
    () => createChannelNameMatcher(channelQuery),
    [channelQuery],
  );
  /**
   * 「仅看未订阅」开关。
   *
   * 开着的时候只留没订阅的频道 —— 用来看看还有什么是自己没订的。
   * 置顶那张大卡片是已订阅的频道，所以开关一开它也一起收起来，
   * 否则页面顶上摆着一个已订阅的频道，跟「仅看未订阅」自相矛盾。
   */
  const [onlyUnsubscribed, setOnlyUnsubscribed] = useState(false);
  const restChannels = useMemo(
    () => channels.filter((c) => c.id !== featured?.id),
    [channels, featured?.id],
  );
  const unsubscribedCount = useMemo(
    () => restChannels.filter((c) => !subscribedIds.has(c.id)).length,
    [restChannels, subscribedIds],
  );
  // 全部频道里还没订阅的数量 —— 开关旁边那个数字用这个
  // （置顶那张大卡片也算在内，虽然它不在下面的列表里）
  const unsubscribedTotal = useMemo(
    () => channels.filter((c) => !subscribedIds.has(c.id)).length,
    [channels, subscribedIds],
  );
  const visibleChannels = useMemo(
    () =>
      restChannels.filter(
        (c) =>
          matchChannelName(c.name, c.investmentStyle) &&
          (!onlyUnsubscribed || !subscribedIds.has(c.id)),
      ),
    [restChannels, matchChannelName, onlyUnsubscribed, subscribedIds],
  );
  const isFilteringChannels = channelQuery.trim().length > 0;
  // 分母跟着过滤条件走：开着「仅看未订阅」时，分母就是未订阅的总数
  const poolCount = onlyUnsubscribed ? unsubscribedCount : restChannels.length;
  const showCount = isFilteringChannels || onlyUnsubscribed;
  const showFeatured =
    Boolean(featured) && !(onlyUnsubscribed && featured && subscribedIds.has(featured.id));

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="flex flex-col items-center gap-4">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-ink/15 border-t-ink" />
          <p className="text-sm text-ink-mute">加载中...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-5xl mx-auto">
      {/* ============ HERO ============ */}
      <div className="relative mb-8 overflow-hidden rounded-lg border border-ink/10 bg-paper px-5 py-6 md:px-8 md:py-7">
        <div className="relative">
          <div className="mb-2 flex items-center gap-2">
            <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-ink-mute">
              策略信源
            </p>
          </div>

          <h1 className="mb-2 font-serif-cn text-2xl font-semibold tracking-tight text-ink md:text-3xl">
            跟踪值得读的策略观点
          </h1>
          <p className="max-w-2xl text-sm leading-6 text-ink-mute">
            按盘前计划、盘中信号和模拟盘战绩，筛选每天值得跟进的频道。
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <div>
              <span className="text-ink-mute">我的积分</span>
              <span className="ml-2 text-xl font-semibold tabular-nums text-ink">
                {userPoints.toLocaleString()}
              </span>
            </div>
            <div className="h-4 w-px bg-ink/10" />
            <div>
              <span className="text-ink-mute">已接入</span>
              <span className="ml-2 text-xl font-semibold tabular-nums text-ink">
                {subscribedCount}
                <span className="text-sm font-normal text-ink-mute">
                  {" "}/ {channels.length}
                </span>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ============ EMPTY ============ */}
      {channels.length === 0 && (
        <Card className="rounded-lg border border-ink/10 bg-paper shadow-none ring-0">
          <CardContent className="py-16 text-center text-ink-mute">
            暂时没有可接入的策略信源，请稍后再试
          </CardContent>
        </Card>
      )}

      {/* ============ FEATURED (subscribed or first) ============ */}
      {showFeatured && featured && (
        <FeaturedCard
          channel={featured}
          subscribed={isSubscribed(featured.id)}
          membershipLabel={getMembershipLabel(featured.id)}
          subscribing={subscribing === featured.id}
          userPoints={userPoints}
          onSubscribe={handleSubscribe}
          formatMetaDate={formatMetaDate}
          performance={scoreboard[featured.id]}
        />
      )}

      {/* ============ REST ============ */}
      {channels.length > 1 && (
        <div className="mt-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3 px-1">
            <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-ink-mute">
              更多策略信源
              {showCount && (
                <span className="ml-2 normal-case tracking-normal tabular-nums">
                  {visibleChannels.length}/{poolCount}
                </span>
              )}
            </p>
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <ChannelNameSearch
                value={channelQuery}
                onChange={setChannelQuery}
                placeholder="搜索频道"
                className="w-full sm:w-56"
              />
              {/* 仅看未订阅 —— 看看还有哪些是自己没订的 */}
              <label
                title={`共 ${unsubscribedTotal} 个频道还没订阅`}
                className="inline-flex cursor-pointer select-none items-center gap-1.5 rounded-lg border border-border bg-paper px-2.5 py-2 text-xs font-medium text-ink-mute transition hover:border-ink/25 hover:text-ink"
              >
                <input
                  type="checkbox"
                  checked={onlyUnsubscribed}
                  onChange={(event) => setOnlyUnsubscribed(event.target.checked)}
                  className="h-3.5 w-3.5 accent-primary"
                />
                仅看未订阅
                <span className="tabular-nums opacity-70">{unsubscribedTotal}</span>
              </label>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {visibleChannels.map((channel) => {
                const subscribed = isSubscribed(channel.id);
                const membershipLabel = getMembershipLabel(channel.id);
                const loadingThis = subscribing === channel.id;
                const palette = pickPalette(channel.id);
                const annual = getAnnualCost(channel.monthlyCost);
                const annualSaving = channel.monthlyCost * 12 - annual;
                return (
                  <Card
                    key={channel.id}
                    className={`group relative rounded-lg border border-ink/10 bg-paper shadow-none ring-0 transition-colors hover:border-ink/25 ${
                      !channel.isActive ? "opacity-60" : ""
                    }`}
                  >
                    <div className="relative h-24 bg-paper-tint">
                      <div className="absolute inset-0 flex items-center justify-start px-4">
                        <ChannelBadge
                          icon={channel.icon}
                          name={channel.name}
                          palette={palette}
                          size="md"
                        />
                      </div>
                      <div className="absolute right-3 top-3 flex flex-col items-end gap-1.5">
                        {subscribed && (
                          <span className="inline-flex h-[18px] items-center gap-1 rounded-[3px] bg-ink px-1.5 text-[11px] font-medium leading-none text-paper">
                            <Check className="h-2.5 w-2.5" />
                            {membershipLabel}
                          </span>
                        )}
                        {!channel.isActive && (
                          <span className="inline-flex items-center rounded-[3px] border border-ink/15 bg-paper px-1.5 py-0.5 text-[11px] font-medium leading-4 text-ink-mute">
                            暂停
                          </span>
                        )}
                      </div>
                    </div>
                    <CardHeader className="pb-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <h3 className="min-w-0 font-heading text-lg font-semibold leading-tight tracking-tight">
                          {channel.name}
                        </h3>
                        <InvestmentStyleBadge style={channel.investmentStyle} />
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3 pb-4">
                      <p className="text-sm leading-5 text-ink-mute line-clamp-2 min-h-[2.5rem]">
                        {channel.description || "暂无描述"}
                      </p>
                      <div className="flex items-center gap-4 text-xs text-ink-mute">
                        <span>更新 {formatMetaDate(channel.latestMessageAt)}</span>
                      </div>
                    </CardContent>
                    <div className="flex flex-col gap-4 px-6 pb-5 md:flex-row md:items-end md:justify-between">
                      <div className="min-w-0">
                        <p className="text-xl font-semibold tabular-nums leading-none text-ink">
                          {channel.monthlyCost}
                          <span className="ml-1 text-xs font-normal text-ink-mute">
                            积分 / 月
                          </span>
                        </p>
                        <p className="mt-2 text-xs tabular-nums text-ink-mute">
                          年付 <span className="font-medium text-ink-soft">{annual} 分</span>
                          <span className="mx-1.5 text-ink-pale">·</span>
                          省 <span className="font-medium text-ink-soft">{annualSaving}</span>
                        </p>
                      </div>
                      <SubscribeButtons
                        channel={channel}
                        subscribed={subscribed}
                        membershipLabel={membershipLabel}
                        subscribing={loadingThis}
                        userPoints={userPoints}
                        onSubscribe={handleSubscribe}
                      />
                    </div>
                    <PerformanceStrip performance={scoreboard[channel.id]} />
                  </Card>
                );
              })}
          </div>
          {visibleChannels.length === 0 && (
            <div className="rounded-lg border border-ink/10 bg-paper px-6 py-12 text-center">
              <Search className="mx-auto mb-3 h-6 w-6 text-muted-foreground" />
              <p className="text-sm text-foreground">
                {isFilteringChannels
                  ? `没有找到包含「${channelQuery.trim()}」的频道`
                  : "没有未订阅的频道了"}
              </p>
              <button
                type="button"
                onClick={() => {
                  setChannelQuery("");
                  setOnlyUnsubscribed(false);
                }}
                className="mt-2 text-sm text-primary hover:underline"
              >
                {isFilteringChannels ? "清空搜索" : "显示全部频道"}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ChannelBadge({
  icon,
  name,
  palette,
  size,
}: {
  icon: string | null;
  name: string;
  palette: typeof PALETTES[number];
  size: "lg" | "md";
}) {
  const dim = size === "lg" ? "w-16 h-16 text-2xl" : "w-12 h-12 text-lg";
  return (
    <div
      className={`${dim} rounded-lg border border-ink/10 bg-paper flex items-center justify-center font-semibold ${palette.text}`}
    >
      {icon || name.charAt(0)}
    </div>
  );
}

function InvestmentStyleBadge({ style }: { style?: string | null }) {
  const label = style?.trim();
  if (!label) return null;

  const tone =
    INVESTMENT_STYLE_TONES.find((item) => item.match.test(label)) ??
    DEFAULT_STYLE_TONE;
  const Icon = tone.icon;

  return (
    <span
      className={`inline-flex h-[18px] max-w-full shrink-0 items-center gap-1 rounded-[3px] px-1.5 text-[11px] font-medium leading-none ${tone.surface}`}
    >
      <Icon aria-hidden="true" className="h-2.5 w-2.5 shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  );
}

function FeaturedCard({
  channel,
  subscribed,
  membershipLabel,
  subscribing,
  userPoints,
  onSubscribe,
  formatMetaDate,
  performance,
}: {
  channel: Channel;
  subscribed: boolean;
  membershipLabel: string;
  subscribing: boolean;
  userPoints: number;
  onSubscribe: (id: string, cost: number, billingCycle?: BillingCycle) => void;
  formatMetaDate: (iso: string | null | undefined) => string;
  performance?: PaperScoreboardRow;
}) {
  const palette = pickPalette(channel.id);
  const annual = getAnnualCost(channel.monthlyCost);
  const annualSaving = channel.monthlyCost * 12 - annual;
  return (
    <Card className="overflow-hidden rounded-lg border border-ink/10 bg-paper shadow-none ring-0">
      <div className="border-b border-ink/10 bg-paper-tint p-6 md:p-8">
        <div className="relative flex items-start gap-5">
          <ChannelBadge icon={channel.icon} name={channel.name} palette={palette} size="lg" />
          <div className="flex-1 min-w-0">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 className="font-serif-cn text-2xl font-semibold tracking-tight text-ink md:text-3xl">
                {channel.name}
              </h2>
              <InvestmentStyleBadge style={channel.investmentStyle} />
              {subscribed && (
                <span className="inline-flex h-[18px] items-center gap-1 rounded-[3px] bg-ink px-1.5 text-[11px] font-medium leading-none text-paper">
                  <Check className="h-2.5 w-2.5" />
                  {membershipLabel}
                </span>
              )}
              {!channel.isActive && (
                <span className="inline-flex items-center rounded-[3px] border border-ink/15 bg-paper px-1.5 py-0.5 text-[11px] font-medium leading-4 text-ink-mute">
                  暂停
                </span>
              )}
            </div>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-soft md:text-base">
              {channel.description || "暂无描述"}
            </p>
          </div>
        </div>
      </div>
      <div className="p-6 md:p-8 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:flex sm:items-center sm:gap-6">
          <div>
            <p className="text-xs text-ink-mute">最近更新</p>
            <p className="text-base font-semibold tabular-nums text-ink">
              {formatMetaDate(channel.latestMessageAt)}
            </p>
          </div>
          <div className="hidden h-10 w-px bg-ink/10 sm:block" />
          <div>
            <p className="text-xs text-ink-mute">月费</p>
            <p className="text-2xl font-bold tabular-nums text-ink">
              {channel.monthlyCost}
              <span className="text-xs font-normal text-muted-foreground ml-1">
                积分 / 月
              </span>
            </p>
            <p className="mt-1 text-xs tabular-nums text-ink-mute">
              年付 8 折 <span className="font-medium text-ink-soft">{annual} 积分</span>
              <span className="mx-1.5 text-ink-pale">·</span>
              省 {annualSaving}
            </p>
          </div>
        </div>
        <SubscribeButtons
          channel={channel}
          subscribed={subscribed}
          membershipLabel={membershipLabel}
          subscribing={subscribing}
          userPoints={userPoints}
          onSubscribe={onSubscribe}
          featured
        />
      </div>
      <PerformanceStrip performance={performance} featured />
    </Card>
  );
}

function formatSignedPnl(value: number): string {
  if (!Number.isFinite(value)) return "-";
  const sign = value > 0 ? "+" : "";
  return `${sign}${Math.round(value).toLocaleString("zh-CN")}`;
}

function PerformanceStrip({
  performance,
  featured = false,
}: {
  performance?: PaperScoreboardRow;
  featured?: boolean;
}) {
  const window30 = performance?.windows.find((item) => item.windowDays === 30);
  if (!window30) return null;

  const hasTrades = window30.trades > 0;
  const winRateText = window30.winRate == null ? "-" : `${(window30.winRate * 100).toFixed(1)}%`;
  const rankText =
    window30.rankable && window30.rank ? `第 ${window30.rank} 名` : null;

  return (
    <div
      className={`flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-ink/10 px-4 text-ink-mute ${
        featured ? "py-3.5 text-xs" : "py-3 text-[11px]"
      }`}
    >
      {hasTrades && rankText && (
        <span className="inline-flex items-center gap-1.5 font-medium text-ink-soft">
          <Target className="h-3.5 w-3.5" />
          {rankText}
        </span>
      )}
      <span className={`inline-flex items-baseline gap-1 ${hasTrades ? "" : "text-ink-pale"}`}>
        {!hasTrades && <Target className="h-3.5 w-3.5 self-center text-ink-pale" />}
        <span className="text-[11px]">30日</span>
        <span
          className={`tabular-nums text-sm font-semibold ${
            hasTrades ? "text-ink" : "text-ink-pale"
          }`}
        >
          {window30.trades}
        </span>
        <span className="text-[11px]">笔</span>
      </span>
      {hasTrades && (
        <>
          <span className="inline-flex items-baseline gap-1">
            <span className="text-[11px]">胜率</span>
            <span className="tabular-nums text-sm font-semibold text-ink">{winRateText}</span>
          </span>
          <span className="inline-flex items-baseline gap-1">
            <span className="text-[11px]">盈亏</span>
            <span
              className={`tabular-nums text-sm font-semibold ${
                window30.totalPnl > 0
                  ? "text-rose-600"
                  : window30.totalPnl < 0
                    ? "text-emerald-700"
                    : "text-ink"
              }`}
            >
              {formatSignedPnl(window30.totalPnl)}
            </span>
          </span>
          {window30.maxDrawdown != null && (
            <span className="inline-flex items-baseline gap-1">
              <span className="text-[11px]">回撤</span>
              <span className="tabular-nums text-sm font-semibold text-ink">
                {(window30.maxDrawdown * 100).toFixed(1)}%
              </span>
            </span>
          )}
          {performance && (
            <Link
              href={`/content/${performance.channelId}?tab=performance`}
              className="ml-auto inline-flex items-center gap-1 font-medium text-ink-soft transition-colors hover:text-ink"
            >
              查看明细
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </>
      )}
    </div>
  );
}

function SubscribeButtons({
  channel,
  subscribed,
  membershipLabel,
  subscribing,
  userPoints,
  onSubscribe,
  featured = false,
}: {
  channel: Channel;
  subscribed: boolean;
  membershipLabel: string;
  subscribing: boolean;
  userPoints: number;
  onSubscribe: (id: string, cost: number, billingCycle?: BillingCycle) => void;
  featured?: boolean;
}) {
  const monthlyCantAfford = userPoints < channel.monthlyCost;
  const annual = getAnnualCost(channel.monthlyCost);
  const annualCantAfford = userPoints < annual;
  const size = featured ? "lg" : "default";

  if (subscribed) {
    return (
      <Button
        size={size}
        variant="outline"
        onClick={() => onSubscribe(channel.id, channel.monthlyCost)}
        disabled={subscribing}
        className={featured ? "md:min-w-[160px]" : "w-full md:w-auto"}
      >
        {subscribing ? "处理中" : `${membershipLabel} · 取消`}
      </Button>
    );
  }

  if (!channel.isActive) {
    return (
      <Button
        size={size}
        disabled
        className={featured ? "md:min-w-[160px]" : "w-full md:w-auto"}
      >
        暂不可用
      </Button>
    );
  }

  return (
    <div
      className={`flex gap-2 ${
        featured ? "flex-col sm:flex-row" : "w-full md:w-auto md:flex-col"
      }`}
    >
      <Button
        size={size}
        variant="outline"
        onClick={() => onSubscribe(channel.id, channel.monthlyCost, "monthly")}
        disabled={subscribing || monthlyCantAfford}
        className={featured ? "h-9 sm:min-w-[128px]" : "h-9 flex-1 md:flex-none"}
      >
        {subscribing ? "处理中" : monthlyCantAfford ? "月付积分不足" : "月付订阅"}
      </Button>
      <Button
        size={size}
        onClick={() => onSubscribe(channel.id, channel.monthlyCost, "annual")}
        disabled={subscribing || annualCantAfford}
        className={`h-9 gap-1.5 bg-amber-600 hover:bg-amber-700 ${
          featured ? "sm:min-w-[148px]" : "flex-1 md:flex-none"
        }`}
      >
        {annualCantAfford ? "年付积分不足" : "年付8折"}
        {!annualCantAfford && <ArrowRight className="w-3.5 h-3.5" />}
      </Button>
    </div>
  );
}
