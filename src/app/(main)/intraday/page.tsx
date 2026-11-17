import { listArchivedDates, readArchivedIntraday } from "@/lib/channel-archive";
import { auth } from "@/lib/auth";
import { readDigestForUser } from "@/lib/channel-digest";
import { getIntradaySignals } from "@/lib/intraday-signals";
import { beijingDateLabel } from "@/lib/session-window";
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
  const archived = requested && !isToday ? await readArchivedIntraday(requested) : null;
  const missingArchive = Boolean(requested && !isToday && !archived);
  const [result, digest, archivedDates] = await Promise.all([
    missingArchive
      ? Promise.resolve({
          date: requested as string,
          windowStart: "",
          windowEnd: "",
          isToday: false,
          channels: [],
          totalSignals: 0,
          buyCount: 0,
          sellCount: 0,
        })
      : requested && !isToday
        ? Promise.resolve(
            archived ?? {
              date: requested as string,
              windowStart: "",
              windowEnd: "",
              isToday: false,
              channels: [],
              totalSignals: 0,
              buyCount: 0,
              sellCount: 0,
            },
          )
        : getIntradaySignals(userId, isVip),
    // LLM 汇总是当前这一份，历史日期不配它。
    isToday && userId
      ? readDigestForUser("intraday", userId, isVip).catch(() => null)
      : Promise.resolve(null),
    listArchivedDates(12).catch(() => []),
  ]);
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
        <div className="mt-3">
          <TradingDatePicker today={today} archivedDates={archivedDates} />
        </div>
      </div>

      {missingArchive ? (
        <p className="rounded-xl border border-amber-200/70 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {requested} 这一天没有盘中交易的归档。
          <span className="ml-1 text-amber-800/80">
            归档是在每个交易日收盘后（15:05）落库的，更早的日期没有留档。
          </span>
        </p>
      ) : null}

      <IntradayFeed result={result} digest={scopedDigest} isAdmin={isAdmin} />
    </div>
  );
}
