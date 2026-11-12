import { auth } from "@/lib/auth";
import { listArchivedDates, readArchivedPlan } from "@/lib/channel-archive";
import { readDigest } from "@/lib/channel-digest";
import { filterDigestPoints } from "@/lib/digest-scope";
import { getPlanMessages } from "@/lib/plan-messages";
import { getVisibleChannelNames } from "@/lib/subscription-scope";
import { beijingDateLabel } from "@/lib/session-window";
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
  const [result, digest, archivedDates, visibleChannelNames] = await Promise.all([
    // 历史日期读归档快照；没有归档就退回实时数据。
    requested && !isToday
      ? readArchivedPlan(requested).then(
          (archived) => archived ?? getPlanMessages(userId, isVip),
        )
      : getPlanMessages(userId, isVip),
    // LLM 汇总由定时任务写进 SystemSettings，页面只读 —— 没有就整块不显示。
    // 历史日期不配当前这一份汇总（那是今天的，不是那天的）。
    isToday ? readDigest("plan").catch(() => null) : Promise.resolve(null),
    listArchivedDates(12).catch(() => []),
    // 汇总要点里带频道名的行（频道名｜要点）只留用户看得见的频道 ——
    // 汇总是全局算的，频道内容却是按订阅卖的。
    userId
      ? getVisibleChannelNames(userId, isVip)
      : Promise.resolve(new Set<string>()),
  ]);
  const scopedDigest = digest
    ? { ...digest, points: filterDigestPoints(digest.points, visibleChannelNames) }
    : null;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 px-1 py-2 sm:px-2 sm:py-4">
      <div className="text-center">
        <h1 className="text-xl font-bold text-ink">盘前计划</h1>
        <p className="mt-1 text-sm text-ink-mute">
          {isToday
            ? "收盘后到次日开盘前，各频道发出来的次日计划与复盘"
            : `${requested} 那一交易日的盘前计划与复盘（归档快照）`}
        </p>
        <div className="mt-3">
          <TradingDatePicker today={today} archivedDates={archivedDates} />
        </div>
      </div>

      {session?.user?.id ? null : (
        <p className="rounded-lg border border-amber-200/60 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          登录后可以按频道订阅提醒。
        </p>
      )}

      <PlanFeed result={result} digest={scopedDigest} isAdmin={isAdmin} />
    </div>
  );
}
