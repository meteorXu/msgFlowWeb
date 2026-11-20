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
import {
  beijingDateLabel,
  digestCoversWindow,
  intradayDigestStarted,
  intradayWindowForTradingDate,
  nextIntradayDigestRunLabel,
} from "@/lib/session-window";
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
  const liveResult = lookup.payload ?? {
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
   * 当前是不是**今天这一场**。
   *
   * 开盘前（和休市日），实时取数给的是**上一场**的信号 ——
   * 那一场已经落进历史表了，不该再摆在这一页上冒充「今天」。
   * 这段时间这一页就该是空的 + 一句提示，回看走下面的日期选择器。
   */
  const outsideSession = isToday && !liveResult.isToday;
  // 空状态也要带上**今天这一场**的窗口 —— 页面要显示时段，
  // 分享图的文件名也要用它（空字符串会让时间格式化炸掉）。
  const emptyWindow = intradayWindowForTradingDate(today);
  const result = outsideSession
    ? {
        date: today,
        windowStart: emptyWindow.start.toISOString(),
        windowEnd: emptyWindow.end.toISOString(),
        isToday: false,
        channels: [],
        totalSignals: 0,
        buyCount: 0,
        sellCount: 0,
      }
    : liveResult;

  /**
   * LLM 汇总的来源：
   *   - 历史日期 → 那一交易日的归档汇总
   *   - 今天这一场 → 实时汇总（随盘中信号滚动更新）
   *   - 开盘前/休市 → 不给（上一场的汇总在归档里，不在这一页）
   */
  let digest: ChannelDigest | null = null;
  let digestNote: string | null = null;
  let digestPending: string | null = null;
  if (userId) {
    if (!isToday && requested) {
      digest = await readArchivedIntradayDigestFor(requested, visibleChannelNames).catch(
        () => null,
      );
      digestNote = digest ? `${requested} 收盘归档` : null;
    } else if (!outsideSession && !intradayDigestStarted()) {
      // 09:00-09:30 是集合竞价：信号在收，但今天第一次汇总要 09:30 才生成。
      // 这段时间库里可能还躺着上一场收盘时写的那份 —— 直接读就会
      // 把它当成今天的汇总显示出来。所以这里先挡住，不去读。
      digestPending = "今日尚未开盘，盘中汇总将在 09:30 首次生成";
    } else if (!outsideSession) {
      // 按场次过滤 —— 上一场的陈货不该混进这一场。
      // 期次之外再加一道时间闸：汇总的生成时间必须落在这一场窗口之后。
      const live = await readDigestForUser("intraday", userId, isVip, result.date).catch(
        () => null,
      );
      if (live && digestCoversWindow(live.updatedAt, result.windowStart)) {
        digest = live;
      } else {
        digestPending = `今日盘中汇总尚未生成，下一次在 ${nextIntradayDigestRunLabel()} 更新`;
      }
    } else {
      digestPending = "当前不在交易时段，盘中汇总将在下一个交易日 09:30 生成";
    }
  }

  const [archivedDates] = await Promise.all([listArchivedDates(12).catch(() => [])]);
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

      {outsideSession ? (
        <p className="rounded-xl border border-ink/10 bg-paper-tint px-4 py-3 text-sm text-ink-mute">
          当前不在交易时段（09:00–15:00），今日盘中还没有内容。
          <span className="ml-1 text-ink-pale">
            上一场的记录已归档，可在下方「回看」按日期查看；今日开盘后
            汇总会随盘中信号滚动更新（09:30 / 10:30 / … / 14:30）。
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
        digestPending={digestPending}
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
