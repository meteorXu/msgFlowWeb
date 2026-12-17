import { beijingStamp } from "@/components/report-kit";
import type {
  DailyRecapReport,
  RecapAuctionRow,
  RecapDragonTigerRow,
  RecapSeatRow,
} from "@/lib/daily-recap-types";
import type { PaperDailyLeaderboard } from "@/lib/paper-daily-leaderboard";
import type { StockRankRow } from "@/lib/market-data";
import { cn } from "@/lib/utils";

/**
 * 盘后复盘报告。版式对齐「盘后复盘 · A股每日观察」:
 *   01 今日定调 → 情绪判断 → 02 指数仪表盘 → 03 阶段对比 → 04 涨跌主线 →
 *   05 多空线索 → 06 活跃与承压方向 → 07 情绪力度 → 08 主力净流入 →
 *   09 成交额榜 → 10 涨停梯队 → 11 次日观察重点
 * 配色沿用站内 ink/paper 体系 + 深青主色,A 股「红涨绿跌」习惯。
 */

const TEAL = "#0f4c4e";
const GOLD = "#b08a2e";

function pct(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`;
}

function yi(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  if (Math.abs(v) >= 1e12) return `${(v / 1e12).toFixed(3)}万亿`;
  return `${(v / 1e8).toFixed(0)}亿`;
}

/**
 * The money of the dragon tiger list.
 *
 * The seats move tens of millions and hundreds of millions, not billions: a
 * value that rounds to "0亿" says nothing at all, so below one hundred
 * million the unit becomes 万.
 */
function seatMoney(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const sign = v > 0 ? "+" : v < 0 ? "-" : "";
  const abs = Math.abs(v);
  if (abs >= 1e8) return `${sign}${(abs / 1e8).toFixed(2)}亿`;
  return `${sign}${Math.round(abs / 1e4).toLocaleString("zh-CN")}万`;
}

function num(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return v.toLocaleString("zh-CN");
}

function tone(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "text-ink-mute";
  if (v > 0) return "text-red-600";
  if (v < 0) return "text-emerald-600";
  return "text-ink-mute";
}

function money(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * The leaderboard of the simulation for the day: the channels that traded,
 * ranked by the profit of that day.
 */
function PaperLeaderboard({ board }: { board: PaperDailyLeaderboard }) {
  if (board.rows.length === 0) {
    return <p className="py-4 text-center text-xs text-ink-mute">当日模拟盘无成交</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-sm">
        <thead>
          <tr className="border-b border-ink/10 text-left text-[11px] uppercase tracking-wider text-ink-mute">
            <th className="px-4 py-2 font-normal">#</th>
            <th className="px-2 py-2 font-normal">频道</th>
            <th className="px-2 py-2 text-right font-normal">当日盈亏</th>
            <th className="px-2 py-2 text-right font-normal">累计盈亏</th>
            <th className="px-2 py-2 text-right font-normal">成交</th>
            <th className="px-4 py-2 text-right font-normal">持仓</th>
          </tr>
        </thead>
        <tbody>
          {board.rows.map((row) => (
            <tr key={row.channelId} className="border-b border-ink/5 last:border-0">
              <td className="px-4 py-2 font-mono text-xs text-ink-mute">
                {String(row.rank).padStart(2, "0")}
              </td>
              <td className="px-2 py-2">
                <span className="font-medium text-ink">{row.name}</span>
                <span className="ml-1.5 font-mono text-[11px] text-ink-mute">
                  {row.buys}买/{row.sells}卖
                </span>
              </td>
              <td className={cn("px-2 py-2 text-right font-mono text-xs", tone(row.dayPnl))}>
                {money(row.dayPnl)}
              </td>
              <td className={cn("px-2 py-2 text-right font-mono text-xs", tone(row.cumPnl))}>
                {money(row.cumPnl)}
              </td>
              <td className="px-2 py-2 text-right font-mono text-xs text-ink-soft">{row.trades}</td>
              <td className="px-4 py-2 text-right font-mono text-xs text-ink-soft">
                {row.positionCount}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The stocks that were strong at the call auction.
 *
 * The KOLs trade the auction ("竞价最强的是神州信息"), so the auction is a
 * fact the report can point at.
 */
function AuctionBenchmark({ rows }: { rows: RecapAuctionRow[] }) {
  if (rows.length === 0) {
    return <p className="py-4 text-center text-xs text-ink-mute">今日无竞价风向标数据</p>;
  }
  return (
    <ol className="divide-y divide-ink/5">
      {rows.map((row, index) => (
        <li key={row.code} className="flex items-baseline gap-3 py-2 first:pt-0 last:pb-0">
          <span className="w-6 shrink-0 font-mono text-xs text-ink-mute">
            {String(index + 1).padStart(2, "0")}
          </span>
          <span className="min-w-0 flex-1">
            <span className="font-medium text-ink">{row.name}</span>
            <span className="ml-1.5 font-mono text-[11px] text-ink-mute">{row.code}</span>
            {row.tags.length ? (
              <span className="ml-2 text-[11px] text-ink-mute">{row.tags.join(" / ")}</span>
            ) : null}
          </span>
          <span className={cn("shrink-0 font-mono text-xs", tone(row.auctionPct))}>
            {pct(row.auctionPct)}
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * The seats that moved the day.
 *
 * The institutions and the 游资 of the dragon tiger list: the KOLs talk about
 * the seats all the time ("席位溢价", "彩田路会自己造板块").
 */
function DragonTigerBoard({
  stocks,
  seats,
}: {
  stocks: RecapDragonTigerRow[];
  seats: RecapSeatRow[];
}) {
  if (stocks.length === 0 && seats.length === 0) {
    return <p className="py-4 text-center text-xs text-ink-mute">今日无龙虎榜数据</p>;
  }
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {stocks.length ? (
        <div>
          <h3 className="text-[13px] font-bold text-ink">上榜个股</h3>
          <ul className="mt-2 divide-y divide-ink/5">
            {stocks.slice(0, 10).map((row) => (
              <li key={row.code} className="py-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[13px] text-ink-soft">
                    <span className="font-medium text-ink">{row.name}</span>
                    <span className="ml-1.5 font-mono text-[11px] text-ink-mute">{row.code}</span>
                    {row.rangeDays && row.rangeDays > 1 ? (
                      <span className="ml-1.5 text-[11px] text-ink-mute">{row.rangeDays}日榜</span>
                    ) : null}
                  </span>
                  <span className={cn("shrink-0 font-mono text-xs", tone(row.netValue))}>
                    {seatMoney(row.netValue)}
                  </span>
                </div>
                {row.limitReason ? (
                  <p className="mt-0.5 text-[11px] leading-5 text-ink-mute">{row.limitReason}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {seats.length ? (
        <div>
          <h3 className="text-[13px] font-bold text-ink">游资席位</h3>
          <ul className="mt-2 divide-y divide-ink/5">
            {seats.slice(0, 8).map((seat) => (
              <li key={seat.name} className="py-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[13px] font-medium text-ink">{seat.name}</span>
                  <span className={cn("shrink-0 font-mono text-xs", tone(seat.netValue))}>
                    {seatMoney(seat.netValue)}
                  </span>
                </div>
                {seat.stocks.length ? (
                  <p className="mt-0.5 text-[11px] leading-5 text-ink-mute">
                    {seat.stocks.slice(0, 4).map((s) => s.name).join("、")}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function SectionHead({ no, title, note }: { no: string; title: string; note?: string }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3">
      <h2 className="flex items-baseline gap-2 text-[15px] font-bold text-ink">
        <span
          className="inline-flex h-5 w-5 items-center justify-center rounded-[3px] font-mono text-[11px] font-bold text-white"
          style={{ background: TEAL }}
        >
          {no}
        </span>
        {title}
      </h2>
      {note && <span className="shrink-0 text-[11px] text-ink-mute">{note}</span>}
    </div>
  );
}

function Sparkline({ points }: { points: number[] }) {
  if (points.length < 2) return null;
  const w = 100;
  const h = 30;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const xy = points.map((p, i) => {
    const x = (i / (points.length - 1)) * w;
    const y = h - ((p - min) / span) * h;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-16 w-full" role="img" aria-label="情绪分走势">
      <polyline points={xy.join(" ")} fill="none" stroke={GOLD} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      {points.map((p, i) => {
        const [x, y] = xy[i].split(",");
        return <circle key={i} cx={x} cy={y} r="1.6" fill={GOLD} vectorEffect="non-scaling-stroke" />;
      })}
    </svg>
  );
}

function RankTable({
  rows,
  valueLabel,
  valueOf,
  accent,
}: {
  rows: StockRankRow[];
  valueLabel: string;
  valueOf: (r: StockRankRow) => string;
  accent: "flow" | "turnover";
}) {
  if (rows.length === 0) {
    return <p className="px-4 py-6 text-center text-xs text-ink-mute">暂无数据</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-sm">
        <thead>
          <tr className="border-b border-ink/10 text-left text-[11px] uppercase tracking-wider text-ink-mute">
            <th className="px-4 py-2 font-normal">#</th>
            <th className="px-2 py-2 font-normal">名称 / 代码</th>
            <th className="px-2 py-2 text-right font-normal">收盘</th>
            <th className="px-2 py-2 text-right font-normal">涨跌幅</th>
            <th className="px-4 py-2 text-right font-normal">{valueLabel}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const raw = accent === "flow" ? r.mainNetInflow : r.turnover;
            return (
              <tr key={r.code} className="border-b border-ink/5 last:border-0">
                <td className="px-4 py-2 font-mono text-xs text-ink-mute">{String(r.rank).padStart(2, "0")}</td>
                <td className="px-2 py-2">
                  <span className="font-medium text-ink">{r.name}</span>
                  <span className="ml-1.5 font-mono text-[11px] text-ink-mute">{r.code}</span>
                </td>
                <td className="px-2 py-2 text-right font-mono text-xs text-ink-soft">
                  {r.close !== null ? r.close.toFixed(2) : "—"}
                </td>
                <td className={cn("px-2 py-2 text-right font-mono text-xs", tone(r.changePct))}>
                  {pct(r.changePct)}
                </td>
                <td
                  className={cn(
                    "px-4 py-2 text-right font-mono text-xs",
                    raw !== null && raw < 0 ? "text-emerald-600" : "text-ink",
                  )}
                >
                  {valueOf(r)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function DailyRecapReportView({
  data,
  cardId,
  leaderboard,
}: {
  data: DailyRecapReport;
  cardId?: string;
  leaderboard?: PaperDailyLeaderboard | null;
}) {
  const b = data.breadth;
  const strength = data.sentimentStrength;

  return (
    <article id={cardId} className="overflow-hidden rounded-lg border border-ink/10 bg-paper">
      {/* 头部 */}
      <header className="px-5 py-6 sm:px-7" style={{ background: TEAL }}>
        <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">{data.title}</h1>
        {data.subtitle && (
          <p className="mt-2 max-w-3xl font-serif-cn text-[13px] leading-6 text-white/80">
            {data.subtitle}
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-white/70">
          <span>
            {data.date} · {data.weekday}
          </span>
          <span>收盘数据 15:00</span>
          {data.asOf ? <span>更新于 {beijingStamp(data.asOf)}</span> : null}
          {data.messageCount > 0 && <span>聚合群讨论 {data.messageCount} 条</span>}
          {data.badges.map((badge) => (
            <span
              key={badge}
              className="rounded border px-2 py-0.5 font-medium"
              style={{ borderColor: GOLD, color: GOLD }}
            >
              {badge}
            </span>
          ))}
        </div>
      </header>

      <div className="space-y-7 p-5 sm:p-7">
        {/* 01 今日定调 */}
        <section>
          <SectionHead no="01" title="今日定调" />
          <div className="grid gap-3 sm:grid-cols-3">
            {data.conclusions.length === 0 && (
              <p className="text-sm text-ink-mute sm:col-span-3">本次未生成核心结论</p>
            )}
            {data.conclusions.map((c) => (
              <div key={c.dimension} className="border-t border-ink/10 pt-4">
                <p className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                  {c.dimension}
                </p>
                <h3 className="mt-1.5 text-base font-bold leading-6 text-ink">{c.headline}</h3>
                <p className="mt-2 font-serif-cn text-[13px] leading-6 text-ink-soft">{c.detail}</p>
                {c.tag && (
                  <span
                    className="mt-3 inline-block rounded px-2 py-0.5 text-[11px] font-medium"
                    style={{ background: "rgba(176,138,46,0.12)", color: GOLD }}
                  >
                    {c.tag}
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* 情绪判断 */}
        {data.sentiment.score > 0 && (
          <section className="border-y border-ink/10 bg-paper-tint px-5 py-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <div className="shrink-0 text-center sm:w-28 sm:border-r sm:border-ink/10 sm:pr-5">
                <p className="font-mono text-4xl font-bold leading-none" style={{ color: GOLD }}>
                  {data.sentiment.score}
                </p>
                <p className="mt-1.5 text-[11px] text-ink-mute">
                  {data.sentiment.label || "市场情绪"}
                </p>
              </div>
              <div className="min-w-0">
                {data.sentiment.headline && (
                  <h3 className="text-[15px] font-bold leading-6 text-ink">{data.sentiment.headline}</h3>
                )}
                {data.sentiment.detail && (
                  <p className="mt-1.5 font-serif-cn text-[13px] leading-6 text-ink-soft">
                    {data.sentiment.detail}
                  </p>
                )}
                {Array.isArray(data.sentiment.factors) && data.sentiment.factors.length > 0 ? (
                  <p className="mt-1.5 text-[11px] text-ink-mute">
                    {data.sentiment.base !== undefined ? `情绪分 ${data.sentiment.score}（基准 ${data.sentiment.base}） ` : ""}
                    {data.sentiment.factors
                      .map((f) => `${f.label} ${f.points >= 0 ? "+" : ""}${f.points}（${f.detail}）`)
                      .join(" · ")}
                  </p>
                ) : null}
              </div>
            </div>
          </section>
        )}

        {/* 02 指数仪表盘 */}
        <section>
          <SectionHead no="02" title="指数仪表盘" />
          <div className="grid gap-3 sm:grid-cols-3">
            {data.indices.map((i) => (
              <div key={i.code} className="border-t border-ink/10 pt-4">
                <p className="text-[11px] text-ink-mute">{i.name}</p>
                <p className="mt-1 font-mono text-2xl font-bold leading-none text-ink">
                  {i.close.toFixed(2)}
                </p>
                <p className={cn("mt-1.5 font-mono text-xs", tone(i.changePct))}>
                  {i.change > 0 ? "+" : ""}
                  {i.change.toFixed(2)} · {pct(i.changePct)}
                </p>
              </div>
            ))}
            <div className="border-t border-ink/10 pt-4">
              <p className="text-[11px] text-ink-mute">全市场成交额</p>
              <p className="mt-1 font-mono text-2xl font-bold leading-none text-ink">
                {yi(data.marketTurnover)}
              </p>
              {data.turnoverDeltaText && (
                <p className="mt-1.5 font-mono text-xs text-ink-mute">{data.turnoverDeltaText}</p>
              )}
            </div>
            <div className="border-t border-ink/10 pt-4">
              <p className="text-[11px] text-ink-mute">上涨 / 下跌 / 平盘</p>
              <p className="mt-1 font-mono text-2xl font-bold leading-none text-ink">
                {num(b.up)} / {num(b.down)}
              </p>
              <p className="mt-1.5 font-mono text-xs text-ink-mute">平盘 {num(b.flat)} 家</p>
            </div>
            <div className="border-t border-ink/10 pt-4">
              <p className="text-[11px] text-ink-mute">涨停 / 跌停 / 炸板</p>
              <p className="mt-1 font-mono text-2xl font-bold leading-none text-ink">
                {num(b.limitUp)} / {num(b.limitDown)} / {num(b.brokenLimitUp)}
              </p>
              {b.sealRate !== null && (
                <p className="mt-1.5 font-mono text-xs text-ink-mute">
                  封板率 {(b.sealRate * 100).toFixed(0)}%
                </p>
              )}
            </div>
          </div>
        </section>

        {/* 03 阶段对比 */}
        {data.sentimentHistory.length > 0 && (
          <section>
            <SectionHead
              no="03"
              title="情绪轨迹"
            />
            <div className="border-t border-ink/10 pt-4">
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {data.sentimentHistory.map((p) => (
                  <div
                    key={p.date}
                    className={cn(
                      "rounded px-2 py-2 text-center",
                      p.date === data.date
                        ? "bg-[rgba(176,138,46,0.10)]"
                        : "bg-paper-tint",
                    )}
                  >
                    <p className="font-mono text-lg font-bold" style={{ color: GOLD }}>
                      {p.score}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] text-ink-mute">
                      {p.date.slice(5)}
                      {p.date === data.date ? " 当日" : ""}
                    </p>
                  </div>
                ))}
              </div>
              <div className="mt-3">
                <Sparkline points={data.sentimentHistory.map((p) => p.score)} />
              </div>
              {data.sentimentHistoryNote && (
                <p className="mt-2 font-serif-cn text-[13px] leading-6 text-ink-soft">
                  {data.sentimentHistoryNote}
                </p>
              )}
            </div>
          </section>
        )}

        {/* 04 涨跌主线 */}
        <section>
          <SectionHead no="04" title="涨跌主线" />
          <div className="grid gap-3 md:grid-cols-2">
            {[
              { side: data.strongLine, tone: "up" as const },
              { side: data.weakLine, tone: "down" as const },
            ].map(({ side, tone: t }) => (
              <div
                key={t}
                className="border-t border-ink/10 pt-4"
                style={{ borderTopWidth: 3, borderTopColor: t === "up" ? "#dc2626" : "#059669" }}
              >
                <p className="text-[11px] text-ink-mute">{t === "up" ? "最强主线" : "最弱方向"}</p>
                <h3 className="mt-1 text-base font-bold leading-6 text-ink">
                  {side.title || "—"}
                </h3>
                {side.bullets.length > 0 && (
                  <ul className="mt-3 space-y-2">
                    {side.bullets.map((bl, i) => (
                      <li key={i} className="flex gap-2 text-[13px] leading-6 text-ink-soft">
                        <span className="shrink-0 font-medium text-ink">{bl.label}：</span>
                        <span>{bl.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {side.stocks.length > 0 && (
                  <div className="mt-3 space-y-1 border-t border-ink/5 pt-3">
                    {side.stocks.map((s) => (
                      <div key={s.code} className="flex items-center justify-between text-[13px]">
                        <span className="text-ink">
                          {s.name}
                          <span className="ml-1.5 font-mono text-[11px] text-ink-mute">{s.code}</span>
                        </span>
                        <span className={cn("font-mono text-xs", tone(s.changePct))}>
                          {pct(s.changePct)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* 05 多空线索 */}
        <section>
          <SectionHead no="05" title="多空线索" />
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { title: "支撑项", items: data.longShort.support, color: GOLD },
              { title: "制约项", items: data.longShort.constraint, color: "#0f4c4e" },
              { title: "风险轴", items: data.longShort.risk, color: "#b91c1c" },
            ].map((col) => (
              <div key={col.title} className="border-t border-ink/10 pt-4">
                <h3
                  className="inline-block border-b-2 pb-1 text-sm font-bold"
                  style={{ borderColor: col.color, color: col.color }}
                >
                  {col.title}
                </h3>
                {col.items.length === 0 ? (
                  <p className="mt-3 text-xs text-ink-mute">暂无</p>
                ) : (
                  <ul className="mt-3 space-y-2">
                    {col.items.map((it, i) => (
                      <li key={i} className="text-[13px] leading-6 text-ink-soft">
                        <span className="font-medium text-ink">{it.label}：</span>
                        {it.text}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* 06 活跃与承压方向 */}
        <section>
          <SectionHead no="06" title="今日活跃与承压方向" />
          <div className="grid gap-3 md:grid-cols-2">
            {[
              { title: "活跃方向", list: data.activeSectors, up: true },
              { title: "承压方向", list: data.weakSectors, up: false },
            ].map(({ title, list, up }) => (
              <div key={title} className="border-t border-ink/10 pt-4">
                <h3 className="text-sm font-bold text-ink">{title}</h3>
                {list.length === 0 ? (
                  <p className="mt-3 text-xs text-ink-mute">暂无</p>
                ) : (
                  <ul className="mt-2 divide-y divide-ink/5">
                    {list.map((s) => (
                      <li key={s.name} className="flex items-center justify-between py-2 text-[13px]">
                        <span className="text-ink">{s.name}</span>
                        <span
                          className={cn(
                            "font-mono text-xs",
                            up ? "text-red-600" : "text-emerald-600",
                          )}
                        >
                          {s.changePct !== null ? pct(s.changePct) : `${s.count ?? 0}家${up ? "涨停" : "跌停"}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* 07 情绪力度观察 */}
        <section>
          <SectionHead no="07" title="情绪力度观察" />
          <div className="grid gap-3 grid-cols-2 sm:grid-cols-5">
            <div className="border-t border-ink/10 pt-4 text-center">
              <p className="font-mono text-2xl font-bold" style={{ color: GOLD }}>
                {strength.advanceRatio !== null ? `${(strength.advanceRatio * 100).toFixed(1)}%` : "—"}
              </p>
              <p className="mt-1 text-[11px] text-ink-mute">上涨家数占比</p>
            </div>
            <div className="border-t border-ink/10 pt-4 text-center">
              <p className="font-mono text-2xl font-bold" style={{ color: GOLD }}>
                {strength.sealRate !== null ? `${(strength.sealRate * 100).toFixed(0)}%` : "—"}
              </p>
              <p className="mt-1 text-[11px] text-ink-mute">封板成功率</p>
            </div>
            <div className="border-t border-ink/10 pt-4 text-center">
              <p className="font-mono text-2xl font-bold" style={{ color: GOLD }}>
                {strength.maxHeight}板
              </p>
              <p className="mt-1 text-[11px] text-ink-mute">
                市场最高板{strength.maxHeightStock ? ` · ${strength.maxHeightStock}` : ""}
              </p>
            </div>
            <div className="border-t border-ink/10 pt-4 text-center">
              <p className="font-mono text-2xl font-bold" style={{ color: GOLD }}>
                {strength.upDownRatio !== null ? strength.upDownRatio.toFixed(2) : "—"}
              </p>
              <p className="mt-1 text-[11px] text-ink-mute">涨跌家数比</p>
            </div>
            <div className="border-t border-ink/10 pt-4 text-center">
              <p className="font-mono text-2xl font-bold" style={{ color: GOLD }}>
                {strength.promotionRate !== null && strength.promotionRate !== undefined
                  ? `${(strength.promotionRate * 100).toFixed(0)}%`
                  : "—"}
              </p>
              <p className="mt-1 text-[11px] text-ink-mute">连板晋级率</p>
            </div>
          </div>
        </section>

        {/* 08 主力净流入榜 */}
        <section>
          <SectionHead no="08" title="主力净流入榜" />
          <div className="border-t border-ink/10">
            <RankTable
              rows={data.mainInflowTop}
              valueLabel="主力净流入"
              valueOf={(r) => (r.mainNetInflow === null ? "—" : `${(r.mainNetInflow / 1e8).toFixed(2)}亿`)}
              accent="flow"
            />
          </div>
        </section>

        {/* 09 成交额榜 */}
        <section>
          <SectionHead no="09" title="成交额榜" />
          <div className="border-t border-ink/10">
            <RankTable
              rows={data.turnoverTop}
              valueLabel="成交额"
              valueOf={(r) => (r.turnover === null ? "—" : `${(r.turnover / 1e8).toFixed(2)}亿`)}
              accent="turnover"
            />
          </div>
        </section>

        {/* 10 涨停梯队 */}
        <section>
          <SectionHead no="10" title="涨停梯队" />
          <div className="border-t border-ink/10 pt-4">
            {data.limitUpGroups.length === 0 ? (
              <p className="py-4 text-center text-xs text-ink-mute">今日无涨停数据</p>
            ) : (
              <ol className="divide-y divide-ink/5">
                {data.limitUpGroups.map((g) => (
                  <li key={g.height} className="flex gap-4 py-3 first:pt-0 last:pb-0">
                    <p className="w-14 shrink-0 font-mono text-2xl font-bold leading-none" style={{ color: GOLD }}>
                      {g.height}板
                    </p>
                    <div className="min-w-0">
                      <p className="text-[13px] leading-6 text-ink-soft">
                        {g.stocks.map((s) => s.name).join("、")}
                        {g.count > g.stocks.length ? ` 等 ${g.count} 只` : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            {data.ladderNote && (
              <p className="mt-4 border-t border-ink/5 pt-3 font-serif-cn text-[13px] leading-6 text-ink-soft">
                {data.ladderNote}
              </p>
            )}
          </div>
        </section>

        {/* 11 次日观察重点 */}
        <section>
          <SectionHead no="11" title="次日观察" />
          <div className="grid gap-3 md:grid-cols-3">
            {[
              { title: "指数与量能", items: data.tomorrowFocus.indexEmotion },
              { title: "主线强度", items: data.tomorrowFocus.mainline },
              { title: "仓位纪律", items: data.tomorrowFocus.position },
            ].map((col) => (
              <div key={col.title} className="border-t border-ink/10 pt-4">
                <h3 className="text-sm font-bold text-ink">{col.title}</h3>
                {col.items.length === 0 ? (
                  <p className="mt-3 text-xs text-ink-mute">暂无</p>
                ) : (
                  <ol className="mt-3 space-y-2">
                    {col.items.map((it, i) => (
                      <li key={i} className="flex gap-2 text-[13px] leading-6 text-ink-soft">
                        <span className="shrink-0 font-mono text-xs text-ink-mute">{i + 1}.</span>
                        <span>{it}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* 12 竞价风向标 —— 集合竞价里最强的那些 */}
        {(data.auctionBenchmark?.length ?? 0) > 0 && (
          <section>
            <SectionHead no="12" title="竞价风向标" note="集合竞价" />
            <div className="border-t border-ink/10 pt-4">
              <AuctionBenchmark rows={data.auctionBenchmark ?? []} />
              <p className="mt-3 text-[11px] text-ink-mute">数据来源：同花顺金融数据</p>
            </div>
          </section>
        )}

        {/* 13 龙虎榜 —— 上榜个股与游资席位 */}
        {(data.dragonTiger?.length ?? 0) > 0 || (data.hotMoneySeats?.length ?? 0) > 0 ? (
          <section>
            <SectionHead no="13" title="龙虎榜" note="上榜个股与游资席位" />
            <div className="border-t border-ink/10 pt-4">
              <DragonTigerBoard stocks={data.dragonTiger ?? []} seats={data.hotMoneySeats ?? []} />
              <p className="mt-3 text-[11px] text-ink-mute">数据来源：同花顺金融数据</p>
            </div>
          </section>
        ) : null}

        {/* 14 大V观点 —— 唯一会随时间变化的一块，收盘后每 3 小时增量刷新 */}
        {data.kolInsights && data.kolInsights.length > 0 && (
          <section>
            <SectionHead
              no="12"
              title="大V观点"
              note={
                data.kolUpdatedAt
                  ? `更新于 ${new Date(data.kolUpdatedAt).toLocaleString("zh-CN", {
                      month: "numeric",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                      hour12: false,
                    })}`
                  : undefined
              }
            />
            <div className="grid gap-2 md:grid-cols-2">
              {data.kolInsights.map((item, i) => (
                <div
                  key={`${item.channel}-${i}`}
                  className="border-t border-ink/10 pt-4"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-sm font-bold text-ink">{item.channel}</h3>
                    <span className="shrink-0 font-mono text-[11px] text-ink-mute">
                      {item.tone}
                      {item.mentions > 1 ? ` · ${item.mentions}次` : ""}
                    </span>
                  </div>
                  <p className="mt-2 text-[13px] leading-6 text-ink-soft">{item.viewpoint}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 15 实盘龙虎榜 —— 当天有模拟盘成交的频道，按当日盈利排名 */}
        {leaderboard && leaderboard.rows.length > 0 && (
          <section>
            <SectionHead no="15" title="实盘龙虎榜" note={leaderboard.tradingDate} />
            <div className="border-t border-ink/10 pt-4">
              <PaperLeaderboard board={leaderboard} />
              {leaderboard.totalChannels > leaderboard.rows.length ? (
                <p className="mt-3 text-xs text-ink-mute">
                  当日共有 {leaderboard.totalChannels} 个频道在模拟盘有成交，列出前{" "}
                  {leaderboard.rows.length} 名。
                </p>
              ) : null}
            </div>
          </section>
        )}
      </div>
    </article>
  );
}
