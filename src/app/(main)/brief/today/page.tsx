import { auth } from "@/lib/auth";
import { loadArchivedOrLive } from "@/lib/archive-view";
import { listArchivedDates, readArchivedPlanFor } from "@/lib/channel-archive";
import { readDigestForUser } from "@/lib/channel-digest";
import { getPlanMessages } from "@/lib/plan-messages";
import { getVisibleChannelIds } from "@/lib/subscription-scope";
import { beijingDateLabel } from "@/lib/session-window";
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
  const visibleChannelIds = userId ? await getVisibleChannelIds(userId, isVip) : null;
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
  const [digest, archivedDates] = await Promise.all([
    // LLM 汇总由定时任务写进 SystemSettings，页面只读 —— 没有就整块不显示。
    // 历史日期不配当前这一份汇总（那是今天的，不是那天的）。
    isToday && userId
      ? readDigestForUser("plan", userId, isVip).catch(() => null)
      : Promise.resolve(null),
    listArchivedDates(12).catch(() => []),
  ]);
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

      <PlanFeed result={result} digest={scopedDigest} isAdmin={isAdmin} />

      {/* 回看放在内容下方 —— 顶部的位置让给主要内容了 */}
      <div className="mt-3">
        <TradingDatePicker today={today} archivedDates={archivedDates} />
      </div>

      {/* 滚过一屏才出现的「回到顶部」小浮标 */}
      <BackToTop />
    </div>
  );
}
