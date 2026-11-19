import { auth } from "@/lib/auth";
import { loadArchivedOrLive } from "@/lib/archive-view";
import {
  listArchivedDates,
  readArchivedPlanDigestFor,
  readArchivedPlanFor,
} from "@/lib/channel-archive";
import { readDigestForUser, type ChannelDigest } from "@/lib/channel-digest";
import { getPlanMessages } from "@/lib/plan-messages";
import { getVisibleChannelIds, getVisibleChannelNames } from "@/lib/subscription-scope";
import {
  beijingDateLabel,
  digestCoversWindow,
  nextPlanDigestRunLabel,
} from "@/lib/session-window";
import { BackToTop } from "@/components/back-to-top";
import { TradingDatePicker } from "@/components/trading-date-picker";
import { PlanFeed } from "./plan-feed";

export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function BriefTodayPage({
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
  // 归档是全局落的库，读的时候按订阅过滤 —— 频道内容是按订阅卖的
  const [visibleChannelIds, visibleChannelNames] = await Promise.all([
    userId ? getVisibleChannelIds(userId, isVip) : Promise.resolve(null),
    userId ? getVisibleChannelNames(userId, isVip) : Promise.resolve(null),
  ]);
  // 历史日期只读归档快照；没有归档就明确说没有（以前是静默退回实时数据）。
  const lookup = await loadArchivedOrLive(
    requested,
    isToday,
    (date) => readArchivedPlanFor(date, visibleChannelIds),
    () => getPlanMessages(userId, isVip),
  );
  const missingArchive = lookup.source === "missing";
  const result = lookup.payload ?? {
    windowStart: "",
    windowEnd: "",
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
  if (userId) {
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
  const archivedDates = await listArchivedDates(12).catch(() => []);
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

      {session?.user?.id ? null : (
        <p className="rounded-lg border border-amber-200/60 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          登录后可以按频道订阅提醒。
        </p>
      )}

      {missingArchive ? (
        <p className="rounded-xl border border-amber-200/70 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {requested} 这一天没有盘前计划的归档。
          <span className="ml-1 text-amber-800/80">
            归档是在每个交易日 09:00 落库的，更早的日期没有留档。
          </span>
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
        <TradingDatePicker today={today} archivedDates={archivedDates} />
      </div>

      {/* 滚过一屏才出现的「回到顶部」小浮标 */}
      <BackToTop />
    </div>
  );
}
