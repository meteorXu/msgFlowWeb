import { getCurrentMainUser } from "@/lib/current-user";
import { loadRecapReportForUser } from "@/lib/recap-report";
import { RecapView } from "./recap-view";

/**
 * 盘后复盘（服务端渲染）。
 *
 * 数据在服务端直接读库（cron 生成时写进去的就是同一份），
 * 首屏 HTML 里就有内容 —— 不再是「客户端再请求一次才出现」。
 * 之前那样写的话，任何不等 JS 跑完的渲染方式（无头浏览器、截图工具、
 * 巡检脚本）看到的都只有一句「正在整理今天的复盘…」。
 */
export default async function RecapPage() {
  const { user } = await getCurrentMainUser();
  const { report, isPreviousTradingDay } = await loadRecapReportForUser(user.id);

  if (!report) {
    return (
      <div className="mx-auto w-full max-w-5xl px-1 py-2 sm:px-2 sm:py-4">
        <div className="rounded-xl border border-ink/10 bg-paper p-8 text-center text-sm text-ink-mute">
          今日盘后复盘尚未生成（收盘 15:00 后开放）。
          <p className="mt-2 text-xs text-ink-pale">每天 15:30 由定时任务自动生成。</p>
        </div>
      </div>
    );
  }

  return (
    <RecapView report={report} isPreviousTradingDay={isPreviousTradingDay} />
  );
}
