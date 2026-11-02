import Link from "next/link";
import { ArrowRight, ChevronRight, Library, Radio, Sparkles, Sunrise, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentMainUser } from "@/lib/current-user";
import { loadDashboardRecentMessages } from "@/lib/dashboard-recent";
import { briefKeyForDate, readBriefFromCache } from "@/lib/brief";
import { readLatestDailyRecap } from "@/lib/daily-recap";
import { DailyRecapReportView } from "@/components/daily-recap-report";
import { getHotThemes } from "@/lib/hot-themes";
import { getMarketSentiment } from "@/lib/market-sentiment";
import { readResearchDigestFromCache, researchDigestKeyForDate } from "@/lib/research-digest";
import { loadStockTemperature } from "@/lib/stock-temperature-service";

export const dynamic = "force-dynamic";

type LensTone = "slate" | "amber" | "rose" | "sky" | "emerald";

const toneClasses: Record<LensTone, { chip: string; frame: string; accent: string }> = {
  slate: {
    chip: "border-slate-300 bg-slate-100 text-slate-700",
    frame: "border-slate-200 bg-white",
    accent: "text-slate-900",
  },
  amber: {
    chip: "border-amber-300 bg-amber-50 text-amber-800",
    frame: "border-amber-200 bg-[linear-gradient(180deg,#fffdf7_0%,#ffffff_100%)]",
    accent: "text-amber-900",
  },
  rose: {
    chip: "border-rose-300 bg-rose-50 text-rose-800",
    frame: "border-rose-200 bg-[linear-gradient(180deg,#fff8f8_0%,#ffffff_100%)]",
    accent: "text-rose-900",
  },
  sky: {
    chip: "border-sky-300 bg-sky-50 text-sky-800",
    frame: "border-sky-200 bg-[linear-gradient(180deg,#f6fbff_0%,#ffffff_100%)]",
    accent: "text-sky-900",
  },
  emerald: {
    chip: "border-emerald-300 bg-emerald-50 text-emerald-800",
    frame: "border-emerald-200 bg-[linear-gradient(180deg,#f7fdf9_0%,#ffffff_100%)]",
    accent: "text-emerald-900",
  },
};

function stripMarkdown(input: string, maxLength: number): string {
  const collapsed = input
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/^[-*+]\s+/gm, "")
    .replace(/^\d+\.\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

  if (collapsed.length <= maxLength) return collapsed;
  return `${collapsed.slice(0, Math.max(0, maxLength - 1)).trimEnd()}...`;
}

/** 北京日期 YYYY-MM-DD */
function beijingTodayLabel(): string {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
}

function formatBjTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatCount(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "-";
  return value.toLocaleString("zh-CN");
}

function temperatureLabel(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "待刷新";
  if (value >= 82) return "沸腾";
  if (value >= 72) return "过热";
  if (value >= 60) return "发热";
  if (value >= 52) return "偏暖";
  if (value >= 45) return "适中";
  if (value >= 38) return "较冷";
  if (value >= 28) return "偏冷";
  return "冰点";
}

function firstListLine(content: string, fallback: string, maxLength: number): string {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*#\d.\s]+/, "").trim())
    .filter(Boolean);
  if (lines.length === 0) return fallback;
  return stripMarkdown(lines[0], maxLength);
}

function toneForIndex(index: number): LensTone {
  return (["rose", "amber", "sky", "slate", "emerald"] as LensTone[])[index] ?? "slate";
}

export default async function WorkspacePage() {
  const { session, user } = await getCurrentMainUser();
  const [sentiment, themes, brief, digest, recentMessages, stockTemperature, latestRecap] =
    await Promise.all([
      getMarketSentiment(),
      getHotThemes(),
      readBriefFromCache(briefKeyForDate()),
      readResearchDigestFromCache(researchDigestKeyForDate()),
      loadDashboardRecentMessages(user.id, 6),
      loadStockTemperature(),
      // 工作台展示「最近一份」盘后复盘：收盘前当天通常还没生成，回退到上一份。
      readLatestDailyRecap(),
    ]);

  const isVip = session.user.isVip === true;
  const stockSnapshot = stockTemperature.kind === "cached" ? stockTemperature.stored : null;
  const topTheme = themes.themes[0] ?? null;
  const digestSections = digest?.sections ?? [];
  const watchlistSection = digestSections.find((section) => section.id === "watchlist") ?? null;
  const channelsSection = digestSections.find((section) => section.id === "channels") ?? null;
  const lenses = [
    {
      key: "emotion",
      title: "情绪",
      eyebrow: "Market Pulse",
      tone: "rose" as const,
      body: stripMarkdown(sentiment.summary || "今日情绪信号暂缺。", 82),
      metric: `${sentiment.mood}${stockSnapshot?.temperature ? ` / ${temperatureLabel(Number(stockSnapshot.temperature))}` : ""}`,
      points: [
        `上涨 ${formatCount(sentiment.up)}`,
        `下跌 ${formatCount(sentiment.down)}`,
        `温度 ${typeof stockSnapshot?.temperature === "number" ? `${stockSnapshot.temperature.toFixed(0)}°` : "待刷新"}`,
      ],
      href: "/sentiment",
      hrefLabel: "看情绪面板",
    },
    {
      key: "expectation",
      title: "预期",
      eyebrow: "Expectation",
      tone: "amber" as const,
      body: topTheme
        ? `市场预期围绕「${topTheme.name}」展开，先观察主线强度和核心标的的持续性。`
        : sentiment.tips[0] || "等待盘面信号确认后再形成明确预期。",
      metric: sentiment.mood || "预期待确认",
      points: [
        topTheme?.heat ? `主线热度 ${topTheme.heat}` : "主线待确认",
        sentiment.tips[1] || "关注盘中反馈",
        sentiment.asOf ? `更新 ${formatBjTime(sentiment.asOf)}` : "",
      ].filter(Boolean),
      href: "/sentiment",
      hrefLabel: "看市场信号",
    },
    {
      key: "leaders",
      title: "龙头",
      eyebrow: "Themes",
      tone: "sky" as const,
      body: topTheme ? stripMarkdown(topTheme.explain, 82) : "今天还没有提炼出稳定主线。",
      metric: topTheme?.name ?? "主线待识别",
      points: topTheme?.stocks?.length
        ? topTheme.stocks.slice(0, 3)
        : ["等待题材聚类结果"],
      href: "/themes",
      hrefLabel: "看主线题材",
    },
    {
      key: "ladder",
      title: "梯队",
      eyebrow: "Live Flow",
      tone: "slate" as const,
      body: channelsSection
        ? firstListLine(channelsSection.body || channelsSection.items.join("\n"), "订阅频道还没有形成明显梯队。", 82)
        : recentMessages[0]
          ? stripMarkdown(recentMessages[0].content || recentMessages[0].firstImage?.ocrText || "最新频道消息已入流。", 82)
          : "订阅频道暂时没有新的消息流。",
      metric: `${recentMessages.length} 条盘中线索`,
      points: recentMessages.slice(0, 3).map((message) => `${message.channel.name} ${formatBjTime(message.createdAt)}`),
      href: "/zhibojian",
      hrefLabel: "看实时流",
    },
    {
      key: "structure",
      title: "低吸结构",
      eyebrow: "Watchlist",
      tone: "emerald" as const,
      body: watchlistSection
        ? firstListLine(watchlistSection.body || watchlistSection.items.join("\n"), "低吸观察结构尚未形成。", 82)
        : stripMarkdown(digest?.content || "当前没有可复用的低吸结构摘要。", 82),
      metric: watchlistSection?.title ?? (isVip ? "研究观察清单" : "研究观察"),
      points: watchlistSection?.items?.slice(0, 3).length
        ? watchlistSection.items.slice(0, 3).map((item) => stripMarkdown(item, 34))
        : [isVip ? "等待研究摘要更新" : "开通 VIP 后显示完整结构"],
      href: isVip ? "/research" : "/research-intelligence",
      hrefLabel: isVip ? "看研究智库" : "看智库预览",
    },
  ];

  return (
    <div className="w-full space-y-10 pb-4">
      {/* ============ 主体：盘后复盘报告 ============
          版式与数据来源对齐「盘后复盘 · A股每日观察」：
          三个核心结论 → 情绪判断 → 指数仪表盘 → 阶段对比 → 涨跌主线 →
          多空线索 → 活跃与承压方向 → 情绪力度 → 主力净流入 → 成交额榜 →
          涨停梯队 → 次日观察重点。
          行情事实来自腾讯行情/东方财富（market-data.ts），叙事由 LLM 生成。 */}
      {latestRecap ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.24em] text-ink-mute">
                Daily Intelligence
              </p>
              <h2 className="mt-1 font-serif-cn text-2xl text-ink">今日情报总览</h2>
              <p className="mt-1 text-xs text-ink-mute">
                数据日期 {latestRecap.report.date || latestRecap.date}
                {latestRecap.report.date !== beijingTodayLabel() ? "（最近一份已生成）" : ""}
              </p>
            </div>
            <Link
              href="/recap"
              className="inline-flex items-center gap-1 text-sm font-medium text-ink transition-colors hover:text-sky-700"
            >
              查看完整复盘
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <DailyRecapReportView data={latestRecap.report} />
        </section>
      ) : (
        <section className="rounded-xl border border-ink/10 bg-paper px-6 py-14 text-center shadow-sm">
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-ink-mute">
            Daily Intelligence
          </p>
          <h2 className="mt-2 font-serif-cn text-2xl text-ink">今日盘后复盘尚未生成</h2>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-ink-mute">
            盘后复盘在交易日 15:30 之后生成。届时这里会展示完整的市场情报报告：三个核心结论、情绪判断、指数仪表盘、涨跌主线、涨停梯队与主力资金榜。
          </p>
          <Link
            href="/recap"
            className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-ink underline"
          >
            前往复盘页
            <ArrowRight className="h-4 w-4" />
          </Link>
        </section>
      )}

      <section className="space-y-4">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.24em] text-slate-500">Today Market</p>
            <h2 className="mt-1 font-serif-cn text-2xl text-ink">市场全景</h2>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {lenses.map((lens) => {
            const tone = toneClasses[lens.tone];
            return (
              <Link
                key={lens.key}
                href={lens.href}
                className={`group flex flex-col rounded-xl border ${tone.frame} bg-white px-4 py-4 shadow-sm transition-colors hover:border-sky-300`}
              >
                <div className="flex items-center justify-between gap-2">
                  <Badge
                    variant="outline"
                    className={`h-6 px-2 text-[10px] uppercase tracking-[0.16em] ${tone.chip}`}
                  >
                    {lens.eyebrow}
                  </Badge>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-300 transition-colors group-hover:text-sky-600" />
                </div>
                <div className={`mt-2 font-serif-cn text-lg leading-6 ${tone.accent}`}>{lens.title}</div>
                <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-600">{lens.body}</p>
                <div className={`mt-2 text-sm font-semibold ${tone.accent}`}>{lens.metric}</div>
              </Link>
            );
          })}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Card className="rounded-xl border border-slate-200 py-0 shadow-sm">
              <CardHeader className="border-b border-slate-100 px-5 py-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] uppercase tracking-[0.22em] text-slate-500">Main Theme</p>
                    <CardTitle className="mt-1 font-serif-cn text-xl text-ink">今日题材 / 主线</CardTitle>
                  </div>
                  <Link href="/themes" className="text-sm text-sky-700 hover:text-sky-800">
                    查看全部
                  </Link>
                </div>
              </CardHeader>
              <CardContent className="space-y-4 px-5 py-5">
                {themes.themes.length > 0 ? themes.themes.slice(0, 3).map((theme, index) => (
                  <div key={theme.name} className="rounded-lg border border-slate-200 bg-slate-50/60 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Theme 0{index + 1}</div>
                        <h3 className="mt-1 text-lg font-semibold text-slate-900">{theme.name}</h3>
                      </div>
                      <Badge variant="outline" className="border-slate-300 bg-white text-slate-700">{theme.heat}</Badge>
                    </div>
                    <p className="mt-3 text-sm leading-6 text-slate-600">{stripMarkdown(theme.explain, 96)}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {theme.stocks.slice(0, 4).map((stock) => (
                        <span key={stock} className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700">
                          {stock}
                        </span>
                      ))}
                    </div>
                  </div>
                )) : (
                  <p className="text-sm leading-6 text-slate-500">当前没有稳定的主线聚类结果。</p>
                )}
              </CardContent>
            </Card>

            <Card className="rounded-xl border border-slate-200 py-0 shadow-sm">
              <CardHeader className="border-b border-slate-100 px-5 py-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] uppercase tracking-[0.22em] text-slate-500">Premarket</p>
                    <CardTitle className="mt-1 font-serif-cn text-xl text-ink">盘前简报</CardTitle>
                  </div>
                  <Sunrise className="h-5 w-5 text-amber-500" />
                </div>
              </CardHeader>
              <CardContent className="space-y-4 px-5 py-5">
                <div className="text-sm leading-7 text-slate-700">
                  {brief ? stripMarkdown(brief.content, 360) : "今日盘前简报尚未生成。"}
                </div>
                <div className="grid grid-cols-2 gap-3 text-sm text-slate-600">
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Source</div>
                    <div className="mt-1 font-semibold text-slate-900">{brief ? formatCount(brief.sourceCount) : "-"}</div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Messages</div>
                    <div className="mt-1 font-semibold text-slate-900">{brief ? formatCount(brief.messageCount) : "-"}</div>
                  </div>
                </div>
                <Link href="/brief/today" className="inline-flex items-center gap-1 text-sm font-medium text-slate-900 hover:text-amber-700">
                  打开完整简报
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </CardContent>
            </Card>
          </div>

          <Card className="rounded-xl border border-slate-200 py-0 shadow-sm">
            <CardHeader className="border-b border-slate-100 px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] uppercase tracking-[0.22em] text-slate-500">Live Feed</p>
                  <CardTitle className="mt-1 font-serif-cn text-xl text-ink">实时消息流</CardTitle>
                </div>
                <Link href="/zhibojian" className="text-sm text-sky-700 hover:text-sky-800">
                  进入直播间
                </Link>
              </div>
            </CardHeader>
            <CardContent className="px-0 py-0">
              {recentMessages.length > 0 ? recentMessages.map((message) => (
                <Link
                  key={message.id}
                  href={`/zhibojian?channelId=${message.channelId}`}
                  className="flex items-start gap-4 border-b border-slate-100 px-5 py-4 last:border-b-0 hover:bg-slate-50/70"
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-lg">
                    {message.channel.icon || "频"}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-3">
                      <p className="truncate text-sm font-semibold text-slate-900">{message.channel.name}</p>
                      <span className="shrink-0 text-xs text-slate-400">{formatBjTime(message.createdAt)}</span>
                    </div>
                    <p className="mt-1 text-sm leading-6 text-slate-600">
                      {stripMarkdown(message.content || message.firstImage?.ocrText || "图片消息", 120)}
                    </p>
                  </div>
                  <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-slate-400" />
                </Link>
              )) : (
                <div className="px-5 py-8 text-sm text-slate-500">订阅频道暂时没有新的实时消息。</div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-5">
          <Card className="rounded-xl border border-slate-200 py-0 shadow-sm">
            <CardHeader className="border-b border-slate-100 px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] uppercase tracking-[0.22em] text-slate-500">Research Desk</p>
                  <CardTitle className="mt-1 font-serif-cn text-xl text-ink">智库摘要</CardTitle>
                </div>
                <Library className="h-5 w-5 text-slate-700" />
              </div>
            </CardHeader>
            <CardContent className="space-y-4 px-5 py-5">
              {isVip ? (
                <>
                  <div className="text-sm leading-7 text-slate-700">
                    {digest ? stripMarkdown(digest.content, 420) : "研究摘要缓存尚未生成。"}
                  </div>
                  {digestSections.length > 0 && (
                    <div className="space-y-3">
                      {digestSections.slice(0, 3).map((section) => (
                        <div key={section.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
                          <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">{section.eyebrow}</div>
                          <div className="mt-1 text-sm font-semibold text-slate-900">{section.title}</div>
                          <p className="mt-2 text-sm leading-6 text-slate-600">
                            {firstListLine(section.body || section.items.join("\n"), "暂无摘要。", 110)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                  <Link href="/research" className="inline-flex items-center gap-1 text-sm font-medium text-slate-900 hover:text-sky-700">
                    打开研究智库
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </>
              ) : (
                <>
                  <div className="rounded-lg border border-amber-200 bg-[linear-gradient(135deg,#fff8e8_0%,#ffffff_100%)] p-4 text-sm leading-7 text-slate-700">
                    研究观察与摘要入口保留在工作台中，完整内容仍按现有 VIP 权限展示。
                  </div>
                  <div className="space-y-2 text-sm text-slate-600">
                    <div className="flex items-start gap-2">
                      <span className="mt-[8px] h-1.5 w-1.5 shrink-0 rounded-full bg-slate-300" />
                      <span>24 小时研究摘要滚动更新</span>
                    </div>
                    <div className="flex items-start gap-2">
                      <span className="mt-[8px] h-1.5 w-1.5 shrink-0 rounded-full bg-slate-300" />
                      <span>催化、风险、个股事实账本结构化沉淀</span>
                    </div>
                    <div className="flex items-start gap-2">
                      <span className="mt-[8px] h-1.5 w-1.5 shrink-0 rounded-full bg-slate-300" />
                      <span>和工作台的低吸结构视角直接打通</span>
                    </div>
                  </div>
                  <Link href="/research-intelligence" className="inline-flex items-center gap-1 text-sm font-medium text-slate-900 hover:text-amber-700">
                    查看智库说明
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </>
              )}
            </CardContent>
          </Card>

        </div>
      </section>
    </div>
  );
}
