import { loadArchivedOrLive } from "@/lib/archive-view";
import {
  listArchivedDates,
  readArchivedIntradayDigestFor,
  readArchivedIntradayFor,
} from "@/lib/channel-archive";
import { auth } from "@/lib/auth";
import { readDigestForUser, type ChannelDigest } from "@/lib/channel-digest";
import { getIntradaySignals } from "@/lib/intraday-signals";
import { readIntradayAuction } from "@/lib/intraday-auction";
import { emptyIntradaySession } from "@/lib/intraday-session-view";
import { getVisibleChannelScope } from "@/lib/subscription-scope";
import {
  fetchRecentTradingDays,
  filterTradingDates,
  resolveTradingDate,
} from "@/lib/trading-calendar";
import {
  beijingDateLabel,
  digestCoversWindow,
  intradayWindowForTradingDate,
  nextIntradayDigestRunLabel,
} from "@/lib/session-window";
import { BackToTop } from "@/components/back-to-top";
import { TradingDatePicker } from "@/components/trading-date-picker";
import { IntradayFeed } from "./intraday-feed";

export const dynamic = "force-dynamic";

export default async function IntradayPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const { date } = await searchParams;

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
  // One query for the whole visible scope: the ids and the names used to be
  // two functions that each ran the same subscription query.
  const visibleScope = userId ? await getVisibleChannelScope(userId, isVip) : null;
  const visibleChannelIds = visibleScope?.channelIds ?? null;
  const visibleChannelNames = visibleScope?.channelNames ?? null;
  const tradingDays = await fetchRecentTradingDays();
  const dateCheck = await resolveTradingDate(date, tradingDays, async (value) =>
    Boolean(await readArchivedIntradayFor(value, visibleChannelIds, { isAdmin })),
  );
  const requested = dateCheck.status === "valid" ? dateCheck.date : null;
  const today = beijingDateLabel(new Date());
  const isToday =
    dateCheck.status === "none" || (requested !== null && requested === today);
  // 历史日期只读归档；查不到就明确说没有，不拿实时数据顶
  const lookup =
    dateCheck.status === "invalid" ||
    dateCheck.status === "non_trading" ||
    dateCheck.status === "unavailable"
      ? { source: "missing" as const, payload: null }
      : await loadArchivedOrLive(
          requested,
          isToday,
          (date) => readArchivedIntradayFor(date, visibleChannelIds, { isAdmin }),
          () => getIntradaySignals(userId, isVip, undefined, {
            isAdmin,
            channelIds: visibleChannelIds,
          }),
        );
  const missingArchive = lookup.source === "missing";
  const invalidDate = dateCheck.status !== "none" && dateCheck.status !== "valid";
  const emptyWindow = intradayWindowForTradingDate(today);
  const liveResult =
    lookup.payload ?? emptyIntradaySession(requested ?? today, emptyWindow.start, emptyWindow.end);

  /**
   * 当前是不是**今天这一场**。
   *
   * 开盘前（和休市日），实时取数给的是**上一场**的信号 ——
   * 那一场已经落进历史表了，不该再摆在这一页上冒充「今天」。
   * 这段时间这一页就该是空的 + 一句提示，回看走下面的日期选择器。
   */
  const outsideSession = isToday && !invalidDate && !liveResult.isToday;
  // 空状态也要带上**今天这一场**的窗口 —— 页面要显示时段，
  // 分享图的文件名也要用它（空字符串会让时间格式化炸掉）。
  const result = outsideSession
    ? emptyIntradaySession(today, emptyWindow.start, emptyWindow.end)
    : liveResult;

  /**
   * LLM 汇总的来源 —— **跟着信号的那一场走**。
   *
   * 信号和汇总必须同源：都是「这一场」的结论。
   * 以前是信号取实时、汇总按时间闸猜，两边可能不是同一场
   * （收盘归档把实时那份清掉之后，就变成「今天的信号 + 没有汇总」）。
   *
   *   - 历史日期 → 那一交易日的归档汇总
   *   - 今天这一场 → 实时汇总（这场还在跑）
   *   - 这一场已经收盘归档 → 归档里的那份（实时那份已被清理）
   *   - 开盘前/休市 → 空 + 提示（这一场还没开始）
   */
  let digest: ChannelDigest | null = null;
  let digestNote: string | null = null;
  let digestPending: string | null = null;
  if (userId && !invalidDate) {
    if (!isToday && requested) {
      digest = await readArchivedIntradayDigestFor(requested, visibleChannelNames).catch(
        () => null,
      );
      digestNote = digest ? `${requested} 收盘归档` : null;
    } else if (outsideSession) {
      // 这一场还没开始 —— 页面上是空的，汇总也该是空的。
      // 文案不写死「下一个交易日」：过了 0 点、今天就是交易日的话，
      // 下一场其实是**今天** 09:30（而 00:30 这一刻还没法从行情接口
      // 区分「今天是不是交易日」—— 当日 K 线要收盘后才进列表）。
      digestPending = "当前不在交易时段，盘中汇总将在下一场开盘（09:30）后生成";
    } else {
      // 这一场是哪一场 —— 以信号为准
      const sessionDate = result.date;
      // 1) 这场还在跑：实时汇总（按场次过滤，上一场的陈货不会混进来）
      const live = await readDigestForUser("intraday", userId, isVip, sessionDate).catch(
        () => null,
      );
      if (live && digestCoversWindow(live.updatedAt, result.windowStart)) {
        digest = live;
      } else {
        // 2) 这场已经收盘归档：实时那份在 15:05 被清掉了，汇总在归档里
        const archived = await readArchivedIntradayDigestFor(
          sessionDate,
          visibleChannelNames,
        ).catch(() => null);
        if (archived) {
          digest = archived;
          digestNote = `${sessionDate} 收盘归档`;
        } else {
          // 3) 两种来源都没有 —— 真的还没生成
          digestPending = `今日盘中汇总尚未生成，下一次在 ${nextIntradayDigestRunLabel()} 更新`;
        }
      }
    }
  }

  /**
   * 竞价风向标是开盘集合竞价的事实，一天一份 —— 由 09:30 的 cron 落库，
   * 页面只读。回看哪一天就读那一天，没开盘/没数据时是 null（前端给一句说明）。
   * 它属于行情事实而不是频道内容，所以不按订阅过滤。
   */
  const auction = invalidDate ? null : await readIntradayAuction(result.date).catch(() => null);

  const archivedDates = filterTradingDates(
    await listArchivedDates(90).catch(() => []),
    tradingDays,
  );
  const scopedDigest = digest;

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

      {/* 回看与盘后复盘一致放在顶部，长列表不用滚到底就能换日期 */}
      <div className="flex justify-center">
        <TradingDatePicker archivedDates={archivedDates} />
      </div>

      {outsideSession ? (
        <p className="rounded-lg border border-ink/10 bg-paper-tint px-4 py-3 text-sm text-ink-mute">
          当前不在交易时段，今日暂无盘中内容。
        </p>
      ) : null}

      {missingArchive && !invalidDate ? (
        <p className="rounded-lg border border-amber-200/70 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {requested} 这一天没有盘中交易的归档。
        </p>
      ) : null}

      {dateCheck.status === "invalid" ? (
        <p className="rounded-lg border border-rose-100 bg-rose-50 px-4 py-3 text-sm text-rose-600">
          回看日期格式无效，请使用 YYYY-MM-DD。
        </p>
      ) : null}

      {dateCheck.status === "non_trading" ? (
        <p className="rounded-lg border border-rose-100 bg-rose-50 px-4 py-3 text-sm text-rose-600">
          {date} 不是交易日，不能回看盘中交易。
        </p>
      ) : null}

      {dateCheck.status === "unavailable" ? (
        <p className="rounded-lg border border-amber-200/70 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {date?.trim()} 这一天没有盘中交易的归档。
        </p>
      ) : null}

      <IntradayFeed
        result={result}
        digest={scopedDigest}
        digestNote={digestNote}
        digestPending={digestPending}
        isAdmin={isAdmin}
        isHistorical={!isToday}
        auction={auction}
      />

      {/* 滚过一屏才出现的「回到顶部」小浮标 */}
      <BackToTop />
    </div>
  );
}
