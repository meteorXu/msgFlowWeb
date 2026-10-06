import { readBriefFromCache, briefKeyForDate } from "@/lib/brief";
import { auth } from "@/lib/auth";
import {
  Activity,
  BarChart3,
  Clock,
  FileText,
  Gauge,
  Radio,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import CopyButton from "./copy-button";
import SaveImageButton from "./save-image-button";
import { wechatFormat } from "@/lib/wechat-format";
import { BriefRenderer } from "@/components/brief-renderer";
import { WatermarkOverlay } from "@/components/watermark-overlay";

export const dynamic = "force-dynamic";

function formatGeneratedAt(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function BriefTodayPage() {
  const session = await auth();
  const key = briefKeyForDate();
  const brief = await readBriefFromCache(key);

  if (!brief) {
    return (
      <div className="mx-auto w-full max-w-5xl">
        <section className="glass-panel overflow-hidden rounded-2xl border border-amber-200/50 bg-gradient-to-br from-amber-50/80 via-white/80 to-sky-50/80 shadow-custom-lg">
          <div className="grid gap-8 px-6 py-10 md:grid-cols-[1fr_280px] md:px-10 md:py-12">
            <div className="space-y-6">
              <div className="inline-flex items-center gap-2 border border-amber-300/50 bg-white/90 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.22em] text-amber-800 shadow-sm backdrop-blur-sm">
                <Sparkles className="h-3.5 w-3.5" />
                Pre-Market Brief
              </div>
              <div className="max-w-2xl space-y-4">
                <h1 className="text-display-md text-gray-950">
                  今日盘前策略简报尚未生成
                </h1>
                <p className="text-base leading-7 text-gray-600">
                  系统将在 08:00、08:30、09:00、09:30 逐次刷新隔夜频道信源、OCR 与链接资料。
                </p>
              </div>
              <p className="inline-flex items-center gap-2 rounded-lg border border-amber-200/50 bg-white/90 px-3 py-2 text-xs font-medium text-amber-900 shadow-sm backdrop-blur-sm">
                后台每日 08:00 / 08:30 / 09:00 / 09:30 刷新
              </p>
            </div>

            <div className="grid content-start gap-3">
              <MetricTile icon={Clock} label="生成节奏" value="08:00 / 08:30 / 09:00 / 09:30" />
              <MetricTile icon={Radio} label="覆盖对象" value="订阅信源" />
              <MetricTile icon={Gauge} label="输出格式" value="策略简报" />
            </div>
          </div>
        </section>
      </div>
    );
  }

  const wechatText = wechatFormat(brief.content);
  const generatedAt = formatGeneratedAt(brief.generatedAt);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <section className="glass-panel overflow-hidden rounded-2xl border border-gray-200/50 bg-gradient-to-br from-slate-900/95 via-slate-800/95 to-sky-900/95 shadow-custom-lg">
        <div className="grid gap-6 p-5 md:grid-cols-[minmax(0,1fr)_360px] md:p-6">
          <div className="min-h-56 p-3 text-white md:p-5" style={{ textShadow: "0 2px 12px oklch(0 0 0 / 0.5)" }}>
            <div className="mb-5 inline-flex items-center gap-2 border border-white/20 bg-white/15 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.22em] text-sky-100 backdrop-blur-sm">
              <BarChart3 className="h-3.5 w-3.5" />
              MSGFLOW MORNING NOTE
            </div>
            <div className="max-w-2xl">
              <h1 className="text-display-md">
                今日盘前策略简报
              </h1>
              <p className="mt-4 max-w-xl text-base leading-7 text-sky-50/85">
                聚合隔夜频道观点、主题催化、OCR 与链接资料，形成开盘前可复盘、可追踪的交易情报摘要。
              </p>
            </div>
          </div>

          <div className="grid gap-3 rounded-xl border border-white/70 bg-white/90 p-4 shadow-custom-md backdrop-blur">
            <MetricTile icon={Clock} label="数据窗口" value={`${brief.window.startLabel} - ${brief.window.endLabel}`} />
            <MetricTile icon={Activity} label="生成时间" value={generatedAt} />
            <MetricTile icon={FileText} label="简报编号" value={key.replace("brief_", "")} />
          </div>
        </div>
      </section>

      <div className="glass-panel flex flex-col gap-3 rounded-xl border border-gray-200/50 px-3 py-3 shadow-custom-md sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3 text-sm text-gray-600 dark:text-gray-300">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gray-950 text-white shadow-sm dark:bg-white/10 dark:ring-1 dark:ring-white/20">
            <Radio className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="font-medium text-gray-950 dark:text-white">盘前情报工作台</p>
            <p className="truncate text-xs text-gray-500 dark:text-gray-400">
              微信富文本复制、策略简报存图、当前窗口刷新
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SaveImageButton
            targetId="brief-capture"
            filename={`${key}.png`}
            className="border-gray-300 bg-white text-gray-900 hover:bg-gray-50 dark:border-white/20 dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
          />
          <CopyButton
            text={wechatText}
            label="复制到微信"
            className="bg-sky-900 hover:bg-sky-950 focus:ring-sky-900/20"
          />
        </div>
      </div>

      <article id="brief-capture" className="relative overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <WatermarkOverlay
          mode="absolute"
          userLabel={session?.user?.name ?? session?.user?.id}
          userId={session?.user?.id}
        />
        <header className="border-b border-gray-200 bg-[linear-gradient(90deg,#fffaf0_0%,#ffffff_54%,#f7fbff_100%)] px-6 py-6 md:px-8">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-amber-700">
            Pre-Market Strategy
          </p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight text-gray-950 md:text-3xl">
            盘前早知道
          </h2>
          <p className="mt-2 text-sm text-gray-600">
            {brief.window.endLabel} 视角 · 数据窗口 {brief.window.startLabel} 至 {brief.window.endLabel}
          </p>
        </header>

        <section className="bg-[linear-gradient(180deg,#ffffff_0%,#fbfcfd_100%)] p-5 md:p-8">
          <BriefRenderer content={brief.content} />
        </section>
      </article>
    </div>
  );
}

function MetricTile({
  icon: Icon,
  label,
  value,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-md border border-gray-200/80 bg-white/82 px-3 py-3 shadow-sm">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-gray-950 text-white">
        <Icon className="h-4 w-4" />
      </div>
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-gray-500">{label}</p>
        <p className="mt-0.5 truncate text-sm font-semibold text-gray-950">{value}</p>
      </div>
    </div>
  );
}
