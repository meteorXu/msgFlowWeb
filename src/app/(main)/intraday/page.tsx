import { loadArchivedOrLive } from "@/lib/archive-view";
import {
  listArchivedDates,
  readArchivedIntradayDigestFor,
  readArchivedIntradayFor,
} from "@/lib/channel-archive";
import { auth } from "@/lib/auth";
import { readDigestForUser, type ChannelDigest } from "@/lib/channel-digest";
import { getIntradaySignals } from "@/lib/intraday-signals";
import { getVisibleChannelIds, getVisibleChannelNames } from "@/lib/subscription-scope";
import { beijingDateLabel } from "@/lib/session-window";
import { lastClosedSessionUtc } from "@/lib/trading-calendar";
import { BackToTop } from "@/components/back-to-top";
import { TradingDatePicker } from "@/components/trading-date-picker";
import { IntradayFeed } from "./intraday-feed";

export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function IntradayPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const { date } = await searchParams;
  const requested = date && DATE_RE.test(date) ? date : null;
  const today = beijingDateLabel(new Date());
  const isToday = !requested || requested === today;

  // session 要先拿到 —— 频道范围按用户订阅过滤。
  const session = await auth();
  // 管理员才能改判信号分类 —— 普通用户连改判入口都看不到。
  const isAdmin = session?.user?.role === "admin";
  const userId = session?.user?.id ?? null;
  const isVip = session?.user?.isVip === true;
  // 历史日期只读归档快照。
  // **没有归档就明确说没有** —— 以前是静默退回实时数据，
  // 于是你选哪天看到的都是别的日期的东西，回看等于坏了。
  // 归档是全局落的库，读的时候按订阅过滤 —— 频道内容是按订阅卖的
  const [visibleChannelIds, visibleChannelNames] = await Promise.all([
    userId ? getVisibleChannelIds(userId, isVip) : Promise.resolve(null),
    userId ? getVisibleChannelNames(userId, isVip) : Promise.resolve(null),
  ]);
  // 历史日期只读归档；查不到就明确说没有，不拿实时数据顶
  const lookup = await loadArchivedOrLive(
    requested,
    isToday,
    (date) => readArchivedIntradayFor(date, visibleChannelIds),
    () => getIntradaySignals(userId, isVip),
  );
  const missingArchive = lookup.source === "missing";
  const result = lookup.payload ?? {
    date: (requested ?? today) as string,
    windowStart: "",
    windowEnd: "",
    isToday: false,
    channels: [],
    totalSignals: 0,
    buyCount: 0,
    sellCount: 0,
  };

  /**
   * LLM 汇总的来源分三种：
   *   - 历史日期  → 那一交易日的归档汇总
   *   - 盘中时段  → 实时汇总（随盘中信号滚动更新）
   *   - 开盘前/休市 → 上一场收盘时的归档汇总
   *
   * 开盘前不能拿实时那份：它会被下一场的汇总覆盖，
   * 页面上就会出现「昨天的要点配今天的数据」。
   */
  let digest: ChannelDigest | null = null;
  let digestNote: string | null = null;
  let archivedSessionDate: string | null = null;
  if (userId) {
    if (!isToday && requested) {
      digest = await readArchivedIntradayDigestFor(requested, visibleChannelNames).catch(
        () => null,
      );
      digestNote = digest ? `${requested} 收盘归档` : null;
    } else if (result.isToday) {
      // 按场次过滤 —— 上一场的陈货不该混进这一场
      digest = await readDigestForUser("intraday", userId, isVip, result.date).catch(
        () => null,
      );
    } else {
      const lastClosed = await lastClosedSessionUtc(new Date());
      archivedSessionDate = lastClosed;
      if (archivedSessionDate) {
        digest = await readArchivedIntradayDigestFor(
          archivedSessionDate,
          visibleChannelNames,
        ).catch(() => null);
        digestNote = digest ? `${archivedSessionDate} 收盘归档` : null;
      }
    }
  }

  const [archivedDates] = await Promise.all([listArchivedDates(12).catch(() => [])]);
  const scopedDigest = digest;
  // 开盘前/休市时，页面整体展示的是上一场的归档
  const outsideSession = isToday && !result.isToday;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 px-1 py-2 sm:px-2 sm:py-4">
      <div className="text-center">
        <h1 className="text-xl font-bold text-ink">盘中交易</h1>
        {!isToday ? (
          <p className="mt-1 text-sm text-ink-mute">
            {requested} 那一交易日的盘中买卖（归档快照）
          </p>
        ) : null}
      </div>

      {outsideSession ? (
        <p className="rounded-xl border border-ink/10 bg-paper-tint px-4 py-3 text-sm text-ink-mute">
          当前不在交易时段（09:00–15:00），页面呈现的是上一场
          {archivedSessionDate ? `（${archivedSessionDate}）` : ""}
          收盘时的归档快照。
          <span className="ml-1 text-ink-pale">
            开盘后汇总会随盘中信号滚动更新（09:30 / 10:30 / … / 14:30）。
          </span>
        </p>
      ) : null}

      {missingArchive ? (
        <p className="rounded-xl border border-amber-200/70 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {requested} 这一天没有盘中交易的归档。
          <span className="ml-1 text-amber-800/80">
            归档是在每个交易日收盘后（15:05）落库的，更早的日期没有留档。
          </span>
        </p>
      ) : null}

      <IntradayFeed
        result={result}
        digest={scopedDigest}
        digestNote={digestNote}
        isAdmin={isAdmin}
        isHistorical={!isToday}
      />

      {/* 回看放在内容下方 —— 顶部的位置让给主要内容了 */}
      <div className="mt-3">
        <TradingDatePicker today={today} archivedDates={archivedDates} />
      </div>

      {/* 滚过一屏才出现的「回到顶部」小浮标 */}
      <BackToTop />
    </div>
  );
}
