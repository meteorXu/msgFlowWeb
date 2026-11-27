"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  Check,
  ArrowRight,
  Sparkles,
  Activity,
  Flame,
  BadgePercent,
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
    surface: "border-orange-500/25 bg-orange-50/80 text-orange-950",
    accent: "bg-orange-600 text-white shadow-orange-600/20",
    rule: "bg-orange-500",
    icon: TrendingUp,
  },
  {
    match: /价值|基本面|中长线|长线/,
    surface: "border-emerald-500/25 bg-emerald-50/80 text-emerald-950",
    accent: "bg-emerald-600 text-white shadow-emerald-600/20",
    rule: "bg-emerald-500",
    icon: TrendingUp,
  },
  {
    match: /题材|板块|轮动|趋势/,
    surface: "border-amber-500/25 bg-amber-50/80 text-amber-950",
    accent: "bg-amber-600 text-white shadow-amber-600/20",
    rule: "bg-amber-500",
    icon: Flame,
  },
  {
    match: /宏观|策略|研究/,
    surface: "border-sky-500/25 bg-sky-50/80 text-sky-950",
    accent: "bg-sky-600 text-white shadow-sky-600/20",
    rule: "bg-sky-500",
    icon: Activity,
  },
  {
    match: /量化|情绪|资金/,
    surface: "border-violet-500/25 bg-violet-50/80 text-violet-950",
    accent: "bg-violet-600 text-white shadow-violet-600/20",
    rule: "bg-violet-500",
    icon: Sparkles,
  },
] as const;

const DEFAULT_STYLE_TONE = {
  surface: "border-slate-400/25 bg-slate-50/80 text-slate-900",
  accent: "bg-slate-600 text-white shadow-slate-600/20",
  rule: "bg-slate-500",
  icon: Activity,
};

const PALETTES = [
  { from: "from-rose-500/20", to: "to-orange-400/10", ring: "ring-rose-500/30", text: "text-rose-600", solid: "bg-rose-500" },
  { from: "from-amber-500/20", to: "to-yellow-400/10", ring: "ring-amber-500/30", text: "text-amber-600", solid: "bg-amber-500" },
  { from: "from-emerald-500/20", to: "to-teal-400/10", ring: "ring-emerald-500/30", text: "text-emerald-600", solid: "bg-emerald-500" },
  { from: "from-sky-500/20", to: "to-blue-400/10", ring: "ring-sky-500/30", text: "text-sky-600", solid: "bg-sky-500" },
  { from: "from-violet-500/20", to: "to-fuchsia-400/10", ring: "ring-violet-500/30", text: "text-violet-600", solid: "bg-violet-500" },
  { from: "from-indigo-500/20", to: "to-purple-400/10", ring: "ring-indigo-500/30", text: "text-indigo-600", solid: "bg-indigo-500" },
  { from: "from-pink-500/20", to: "to-rose-400/10", ring: "ring-pink-500/30", text: "text-pink-600", solid: "bg-pink-500" },
  { from: "from-teal-500/20", to: "to-cyan-400/10", ring: "ring-teal-500/30", text: "text-teal-600", solid: "bg-teal-500" },
];

function pickPalette(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PALETTES[h % PALETTES.length];
}

function getAnnualCost(monthlyCost: number): number {
  return Math.floor(monthlyCost * 12 * 0.8);
}

// Hero carousel slides — 3 value props cycled on the channels page header.
// Gradient per slide so the background tints shift with the rotation;
// icons match the slide theme.
const HERO_SLIDES = [
  {
    title: "盘前策略信源池",
    subtitle: "筛选卖方策略、私募投研和大V复盘，把早盘方向、题材催化和风险提示提前送到桌面。",
    Icon: Sparkles,
    gradient: "from-primary/10 via-fuchsia-500/5 to-transparent",
  },
  {
    title: "短线资金与题材节奏",
    subtitle: "跟踪游资席位、龙虎榜反馈、连板梯队和主线切换，捕捉盘中资金偏好的变化。",
    Icon: Flame,
    gradient: "from-orange-500/10 via-rose-500/5 to-transparent",
  },
  {
    title: "市场宽度与情绪温度",
    subtitle: "实时观察涨跌停结构、赚钱效应和板块扩散，辅助判断指数背离与短线拥挤度。",
    Icon: Activity,
    gradient: "from-sky-500/10 via-emerald-500/5 to-transparent",
  },
] as const;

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

  // Hero carousel: cross-fades through 3 value-prop slides. Pauses on
  // hover/focus so the user can read. Respects prefers-reduced-motion
  // (no auto-advance in that case; user can still click the dots).
  const [heroIndex, setHeroIndex] = useState(0);
  const [heroPaused, setHeroPaused] = useState(false);
  useEffect(() => {
    if (heroPaused) return;
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;
    const t = setInterval(() => {
      setHeroIndex((i) => (i + 1) % HERO_SLIDES.length);
    }, 5000);
    return () => clearInterval(t);
  }, [heroPaused]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="flex flex-col items-center gap-4">
          <div className="w-8 h-8 border-2 border-muted border-t-foreground rounded-full animate-spin" />
          <p className="text-sm text-muted-foreground">加载中...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-5xl mx-auto">
      {/* ============ HERO (carousel) ============ */}
      <div className="relative overflow-hidden rounded-2xl border border-primary/20 p-8 md:p-10 mb-8">
        {/* Decorative blur layer — tints per slide */}
        <div
          className={`absolute inset-0 bg-gradient-to-br ${HERO_SLIDES[heroIndex].gradient} transition-colors duration-700`}
        />
        <div className="absolute -top-12 -right-12 w-48 h-48 rounded-full bg-gradient-to-br from-primary/20 to-fuchsia-500/20 blur-3xl pointer-events-none" />

        <div className="relative">
          <div className="flex items-center gap-2 mb-2">
            <Sparkles className="w-4 h-4 text-primary" />
            <p className="text-xs font-medium uppercase tracking-widest text-primary">
              策略信源 · Intelligence Sources
            </p>
          </div>

          {/* Cross-fading slide content. Min-height keeps the block
              from jumping between slides with different copy lengths. */}
          <div className="relative min-h-[7.5rem] md:min-h-[6.5rem]">
            {HERO_SLIDES.map((slide, i) => (
              <div
                key={slide.title}
                className={`absolute inset-0 transition-opacity duration-500 ${
                  i === heroIndex ? "opacity-100" : "opacity-0 pointer-events-none"
                }`}
                aria-hidden={i !== heroIndex}
              >
                <h1 className="text-3xl md:text-4xl font-bold tracking-tight mb-2 flex items-center gap-2">
                  <slide.Icon className="w-7 h-7 md:w-8 md:h-8 text-primary flex-shrink-0" />
                  {slide.title}
                </h1>
                <p className="text-sm md:text-base text-muted-foreground max-w-2xl">
                  {slide.subtitle}
                </p>
              </div>
            ))}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <div>
              <span className="text-muted-foreground">我的积分</span>
              <span className="ml-2 text-xl font-bold tabular-nums">
                {userPoints.toLocaleString()}
              </span>
            </div>
            <div className="h-4 w-px bg-border" />
            <div>
              <span className="text-muted-foreground">已接入</span>
              <span className="ml-2 text-xl font-bold tabular-nums">
                {subscribedCount}
                <span className="text-sm font-normal text-muted-foreground">
                  {" "}/ {channels.length}
                </span>
              </span>
            </div>

            {/* Slide indicators — sit to the right of the stats, aligned
                with the bottom row so they don't push the title down. */}
            <div
              className="ml-auto flex items-center gap-1.5"
              role="tablist"
              aria-label="策略信源介绍"
              onMouseEnter={() => setHeroPaused(true)}
              onMouseLeave={() => setHeroPaused(false)}
              onFocus={() => setHeroPaused(true)}
              onBlur={() => setHeroPaused(false)}
            >
              {HERO_SLIDES.map((slide, i) => (
                <button
                  key={slide.title}
                  role="tab"
                  aria-selected={i === heroIndex}
                  aria-label={`第 ${i + 1} 张：${slide.title}`}
                  onClick={() => setHeroIndex(i)}
                  className={`h-1.5 rounded-full transition-all ${
                    i === heroIndex
                      ? "w-6 bg-primary"
                      : "w-1.5 bg-primary/30 hover:bg-primary/50"
                  }`}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* ============ EMPTY ============ */}
      {channels.length === 0 && (
        <Card>
          <CardContent className="py-16 text-center text-muted-foreground">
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
            <p className="text-xs uppercase tracking-widest text-muted-foreground">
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
                className="inline-flex cursor-pointer select-none items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-2 text-xs font-medium text-muted-foreground transition hover:border-foreground/25 hover:text-foreground"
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
                    className={`group relative overflow-hidden transition-all hover:shadow-lg hover:-translate-y-0.5 ${
                      subscribed ? `ring-2 ${palette.ring}` : ""
                    } ${!channel.isActive ? "opacity-60" : ""}`}
                  >
                    <div
                      className={`h-24 bg-gradient-to-br ${palette.from} ${palette.to} relative`}
                    >
                      <div className="absolute inset-0 flex items-center justify-center">
                        <ChannelBadge
                          icon={channel.icon}
                          name={channel.name}
                          palette={palette}
                          size="md"
                        />
                      </div>
                      <div className="absolute right-3 top-3 flex flex-col items-end gap-1.5">
                        {subscribed && (
                          <Badge className="gap-1 shadow-sm">
                            <Check className="w-3 h-3" />
                            {membershipLabel}
                          </Badge>
                        )}
                        {!channel.isActive && (
                          <Badge variant="secondary">暂停</Badge>
                        )}
                      </div>
                    </div>
                    <CardHeader className="gap-3 pb-2">
                      <h3 className="min-w-0 font-heading text-xl font-semibold leading-tight tracking-tight">
                        {channel.name}
                      </h3>
                      <InvestmentStyleBadge style={channel.investmentStyle} />
                    </CardHeader>
                    <CardContent className="space-y-3 pb-4">
                      <p className="text-sm text-muted-foreground line-clamp-2 min-h-[2.5rem]">
                        {channel.description || "暂无描述"}
                      </p>
                      <div className="flex items-center gap-4 text-xs text-muted-foreground">
                        <span>更新 {formatMetaDate(channel.latestMessageAt)}</span>
                      </div>
                    </CardContent>
                    <div className="flex flex-col gap-4 px-6 pb-5 md:flex-row md:items-end md:justify-between">
                      <div className="min-w-0">
                        <p className="text-2xl font-bold tabular-nums leading-none">
                          {channel.monthlyCost}
                          <span className="text-xs font-normal text-muted-foreground ml-1">
                            积分 / 月
                          </span>
                        </p>
                        <div className="mt-2 grid grid-cols-[auto_auto] items-center gap-x-4 gap-y-1 text-xs">
                          <span className="text-muted-foreground">年付</span>
                          <span className="font-semibold tabular-nums text-amber-700">
                            {annual} 分
                          </span>
                          <span className="inline-flex items-center gap-1 text-muted-foreground">
                            <BadgePercent className="h-3.5 w-3.5" />
                            8 折省
                          </span>
                          <span className="font-semibold tabular-nums text-amber-700">
                            {annualSaving}
                          </span>
                        </div>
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
            <div className="rounded-2xl border border-border bg-muted/30 px-6 py-12 text-center">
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
      className={`${dim} rounded-2xl bg-background shadow-md ring-1 ring-border flex items-center justify-center font-semibold ${palette.text}`}
    >
      {icon || name.charAt(0)}
    </div>
  );
}

function InvestmentStyleBadge({
  style,
  featured = false,
}: {
  style?: string | null;
  featured?: boolean;
}) {
  const label = style?.trim();
  if (!label) return null;

  const tone =
    INVESTMENT_STYLE_TONES.find((item) => item.match.test(label)) ??
    DEFAULT_STYLE_TONE;
  const Icon = tone.icon;

  return (
    <div className={`relative overflow-hidden rounded-lg border ${tone.surface}`}>
      <span className={`absolute inset-y-0 left-0 w-1.5 ${tone.rule}`} aria-hidden="true" />
      <div className="flex items-center gap-3 py-3 pl-5 pr-4">
        <span
          className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl shadow-sm ${tone.accent}`}
          aria-hidden="true"
        >
          <Icon className="h-5 w-5" strokeWidth={2.25} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[10px] font-semibold tracking-[0.2em] text-muted-foreground">
            投资策略
          </span>
          <span
            className={`mt-0.5 block truncate font-heading font-semibold leading-tight text-foreground ${
              featured ? "text-lg" : "text-base"
            }`}
          >
            {label}
          </span>
        </span>
      </div>
    </div>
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
    <Card className="overflow-hidden border-0 shadow-lg">
      <div className={`relative bg-gradient-to-br ${palette.from} ${palette.to} p-6 md:p-8`}>
        <div className="absolute top-0 right-0 w-64 h-64 rounded-full bg-gradient-to-br from-white/40 to-transparent blur-2xl pointer-events-none" />
        <div className="relative flex items-start gap-5">
          <ChannelBadge icon={channel.icon} name={channel.name} palette={palette} size="lg" />
          <div className="flex-1 min-w-0">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 className="text-2xl md:text-3xl font-bold tracking-tight">
                {channel.name}
              </h2>
              {subscribed && (
                <Badge className="gap-1">
                  <Check className="w-3 h-3" />
                  {membershipLabel}
                </Badge>
              )}
              {!channel.isActive && <Badge variant="secondary">暂停</Badge>}
            </div>
            <InvestmentStyleBadge style={channel.investmentStyle} featured />
            <p className="mt-3 text-sm md:text-base text-foreground/80 max-w-2xl leading-relaxed">
              {channel.description || "暂无描述"}
            </p>
          </div>
        </div>
      </div>
      <div className="p-6 md:p-8 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:flex sm:items-center sm:gap-6">
          <div>
            <p className="text-muted-foreground text-xs">最近更新</p>
            <p className="text-base font-semibold tabular-nums">
              {formatMetaDate(channel.latestMessageAt)}
            </p>
          </div>
          <div className="hidden h-10 w-px bg-border sm:block" />
          <div>
            <p className="text-muted-foreground text-xs">月费</p>
            <p className="text-2xl font-bold tabular-nums">
              {channel.monthlyCost}
              <span className="text-xs font-normal text-muted-foreground ml-1">
                积分 / 月
              </span>
            </p>
            <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-amber-700">
              <BadgePercent className="h-3 w-3" />
              年付 8折：{annual} 积分，立省 {annualSaving}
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
  return (
    <div
      className={`flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border/60 px-6 text-xs text-muted-foreground ${
        featured ? "py-3.5" : "py-3"
      }`}
    >
      <span className="mr-auto inline-flex items-center gap-1.5 font-medium text-foreground">
        <Target className="h-3.5 w-3.5 text-muted-foreground" />
        {window30.rankable && window30.rank ? `模拟盘第 ${window30.rank} 名` : "模拟盘样本不足"}
      </span>
      <span className="inline-flex items-baseline gap-1">
        <span className="text-[11px]">30日</span>
        <span className="tabular-nums text-sm font-semibold text-foreground">{window30.trades}</span>
        <span className="text-[11px]">笔</span>
      </span>
      <span className="inline-flex items-baseline gap-1">
        <span className="text-[11px]">胜率</span>
        <span className="tabular-nums text-sm font-semibold text-foreground">{winRateText}</span>
      </span>
      <span className="inline-flex items-baseline gap-1">
        <span className="text-[11px]">盈亏</span>
        <span
          className={`tabular-nums text-sm font-semibold ${
            window30.totalPnl > 0
              ? "text-rose-600"
              : window30.totalPnl < 0
                ? "text-emerald-700"
                : "text-foreground"
          }`}
        >
          {hasTrades ? formatSignedPnl(window30.totalPnl) : "-"}
        </span>
      </span>
      {window30.maxDrawdown != null && (
        <span>
          回撤{" "}
          <span className="tabular-nums text-foreground">
            {(window30.maxDrawdown * 100).toFixed(1)}%
          </span>
        </span>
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
