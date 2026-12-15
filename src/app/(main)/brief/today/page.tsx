import { auth } from "@/lib/auth";
import { loadArchivedOrLive } from "@/lib/archive-view";
import {
  listArchivedDates,
  readArchivedPlanDigestFor,
  readArchivedPlanFor,
} from "@/lib/channel-archive";
import { readDigestForUser, type ChannelDigest } from "@/lib/channel-digest";
import { getPlanMessages } from "@/lib/plan-messages";
import { getVisibleChannelScope } from "@/lib/subscription-scope";
import {
  fetchRecentTradingDays,
  filterTradingDates,
  resolveTradingDate,
} from "@/lib/trading-calendar";
import {
  beijingDateLabel,
  digestCoversWindow,
  nextPlanDigestRunLabel,
} from "@/lib/session-window";
import { BackToTop } from "@/components/back-to-top";
import { TradingDatePicker } from "@/components/trading-date-picker";
import { PlanFeed } from "./plan-feed";

export const dynamic = "force-dynamic";

export default async function BriefTodayPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const { date } = await searchParams;
  const session = await auth();
  // 管理员才能改判信号分类 —— 普通用户连改判入口都看不到。
  const isAdmin = session?.user?.role === "admin";
  const userId = session?.user?.id ?? null;
  const isVip = session?.user?.isVip === true;
  // 归档是全局落的库，读的时候按订阅过滤 —— 频道内容是按订阅卖的
  // One query for the whole visible scope: the ids and the names used to be
  // two functions that each ran the same subscription query.
  const visibleScope = userId ? await getVisibleChannelScope(userId, isVip) : null;
  const visibleChannelIds = visibleScope?.channelIds ?? null;
  const visibleChannelNames = visibleScope?.channelNames ?? null;
  const tradingDays = await fetchRecentTradingDays();
  const dateCheck = await resolveTradingDate(date, tradingDays, async (value) =>
    Boolean(await readArchivedPlanFor(value, visibleChannelIds, { isAdmin })),
  );
  const requested = dateCheck.status === "valid" ? dateCheck.date : null;
  const today = beijingDateLabel(new Date());
  const isToday =
    dateCheck.status === "none" || (requested !== null && requested === today);
  // 历史日期只读归档快照；没有归档就明确说没有（以前是静默退回实时数据）。
  const lookup =
    dateCheck.status === "invalid" ||
    dateCheck.status === "non_trading" ||
    dateCheck.status === "unavailable"
      ? { source: "missing" as const, payload: null }
      : await loadArchivedOrLive(
          requested,
          isToday,
          (date) => readArchivedPlanFor(date, visibleChannelIds, { isAdmin }),
          () => getPlanMessages(userId, isVip, undefined, {
            isAdmin,
            channelIds: visibleChannelIds,
          }),
        );
  const missingArchive = lookup.source === "missing";
  const invalidDate = dateCheck.status !== "none" && dateCheck.status !== "valid";
  const result = lookup.payload ?? {
    // 空结果不参与取数；这里只给前端一个合法时间，避免格式化空字符串。
    windowStart: `${today}T00:00:00.000Z`,
    windowEnd: `${today}T00:00:00.000Z`,
    groups: [],
    total: 0,
    planCount: 0,
    reviewCount: 0,
  };
  /**
   * LLM 汇总的来源：
   *   - 历史日期 → 那一交易日的归档汇总
   *   - 今天     → 实时汇总，但要确认它是**当前这一场**的
   *
   * 收盘之后，页面的计划窗口已经切到下一场了，而下一场的汇总
   * 要到凌晨 0 点才跑出来 —— 这段时间实时那份是**刚收完那一场**的，
   * 拿它顶替下一场就是错的。这段时间不给汇总，改成一句
   * 「盘前计划汇预计在 00:00 更新」。
   */
  let digest: ChannelDigest | null = null;
  let digestPending: string | null = null;
  if (userId && !invalidDate) {
    if (!isToday && requested) {
      digest = await readArchivedPlanDigestFor(requested, visibleChannelNames).catch(
        () => null,
      );
    } else {
      const live = await readDigestForUser("plan", userId, isVip).catch(() => null);
      // 汇总的生成时间要在这一场窗口开始之后 —— 否则是上一场的陈货
      const fresh = Boolean(
        live && digestCoversWindow(live.updatedAt, result.windowStart),
      );
      if (fresh) {
        digest = live;
      } else {
        digestPending = `盘前计划汇预计在 ${nextPlanDigestRunLabel()} 更新`;
      }
    }
  }
  const archivedDates = filterTradingDates(
    await listArchivedDates(90).catch(() => []),
    tradingDays,
  );
  const scopedDigest = digest;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 px-1 py-2 sm:px-2 sm:py-4">
      <div className="text-center">
        <h1 className="text-xl font-bold text-ink">盘前计划</h1>
        {!isToday ? (
          <p className="mt-1 text-sm text-ink-mute">
            {requested} 那一交易日的盘前计划与复盘（归档快照）
          </p>
        ) : null}
      </div>


      {missingArchive && !invalidDate ? (
        <p className="rounded-lg border border-amber-200/70 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {requested} 这一天没有盘前计划的归档。
        </p>
      ) : null}

      {dateCheck.status === "invalid" ? (
        <p className="rounded-lg border border-rose-100 bg-rose-50 px-4 py-3 text-sm text-rose-600">
          回看日期格式无效，请使用 YYYY-MM-DD。
        </p>
      ) : null}

      {dateCheck.status === "non_trading" ? (
        <p className="rounded-lg border border-rose-100 bg-rose-50 px-4 py-3 text-sm text-rose-600">
          {date} 不是交易日，不能回看盘前计划。
        </p>
      ) : null}

      {dateCheck.status === "unavailable" ? (
        <p className="rounded-lg border border-amber-200/70 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {date?.trim()} 这一天没有盘前计划的归档。
        </p>
      ) : null}

      <PlanFeed
        result={result}
        digest={scopedDigest}
        digestPending={digestPending}
        isAdmin={isAdmin}
      />

      {/* 回看放在内容下方 —— 顶部的位置让给主要内容了 */}
      <div className="mt-3">
        <TradingDatePicker
          archivedDates={archivedDates}
        />
      </div>

      {/* 滚过一屏才出现的「回到顶部」小浮标 */}
      <BackToTop />
    </div>
  );
}
