import { readBriefFromCache, briefKeyForDate } from "@/lib/brief";
import { auth } from "@/lib/auth";
import {
  Activity,
  BarChart3,
  Clock,
  FileText,
  Gauge,
  Radio,
  ShieldAlert,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import CopyButton from "./copy-button";
import SaveImageButton from "./save-image-button";
import { wechatFormat } from "@/lib/wechat-format";
import { BriefRenderer } from "@/components/brief-renderer";
import { WatermarkOverlay } from "@/components/watermark-overlay";
import { Badge } from "@/components/ui/badge";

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
        <section className="overflow-hidden rounded-lg border border-amber-200 bg-[linear-gradient(135deg,#fff9ea_0%,#ffffff_58%,#f2f8fc_100%)] shadow-sm">
          <div className="grid gap-8 px-6 py-10 md:grid-cols-[1fr_280px] md:px-10 md:py-12">
            <div className="space-y-6">
              <div className="inline-flex items-center gap-2 border border-amber-300/70 bg-white/70 px-3 py-1 text-xs font-semibold uppercase tracking-[0.22em] text-amber-800">
                <Sparkles className="h-3.5 w-3.5" />
                Pre-Market Brief
              </div>
              <div className="max-w-2xl space-y-3">
                <h1 className="text-3xl font-semibold tracking-tight text-gray-950 md:text-5xl">
                  今日盘前策略简报尚未生成
                </h1>
                <p className="text-sm leading-7 text-gray-600 md:text-base">
                  系统将在 08:00、08:30、09:00、09:30 逐次刷新隔夜频道信源、OCR 与链接资料。
                </p>
              </div>
              <p className="inline-flex items-center gap-2 rounded-md border border-amber-200 bg-white/75 px-3 py-2 text-xs font-medium text-amber-900">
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
  const validationChecklist = brief.validationChecklist ?? [];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <section className="overflow-hidden rounded-lg border border-gray-200 bg-[linear-gradient(135deg,#0f172a_0%,#16415d_48%,#f7f0db_49%,#ffffff_100%)] shadow-sm">
        <div className="grid gap-6 p-5 md:grid-cols-[minmax(0,1fr)_360px] md:p-6">
          <div className="min-h-56 p-3 text-white md:p-5">
            <div className="mb-5 inline-flex items-center gap-2 border border-white/20 bg-white/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.22em] text-sky-100">
              <BarChart3 className="h-3.5 w-3.5" />
              MSGFLOW MORNING NOTE
            </div>
            <div className="max-w-2xl">
              <h1 className="text-3xl font-semibold tracking-tight md:text-5xl">
                今日盘前策略简报
              </h1>
              <p className="mt-4 max-w-xl text-sm leading-7 text-sky-50/82 md:text-base">
                聚合隔夜频道观点、主题催化、OCR 与链接资料，形成开盘前可复盘、可追踪的交易情报摘要。
              </p>
            </div>
          </div>

          <div className="grid gap-3 rounded-lg border border-white/70 bg-white/88 p-4 shadow-sm backdrop-blur">
            <MetricTile icon={Clock} label="数据窗口" value={`${brief.window.startLabel} - ${brief.window.endLabel}`} />
            <MetricTile icon={Activity} label="生成时间" value={generatedAt} />
            <MetricTile icon={FileText} label="简报编号" value={key.replace("brief_", "")} />
          </div>
        </div>
      </section>

      <div className="flex flex-col gap-3 border-y border-gray-200 bg-white px-3 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3 text-sm text-gray-600">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-gray-950 text-white">
            <Radio className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="font-medium text-gray-950">盘前情报工作台</p>
            <p className="truncate text-xs text-gray-500">
              微信富文本复制、策略简报存图、当前窗口刷新
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SaveImageButton
            targetId="brief-capture"
            filename={`${key}.png`}
            className="border-gray-300 bg-white text-gray-900 hover:bg-gray-50"
          />
          <CopyButton
            text={wechatText}
            label="复制到微信"
            className="bg-sky-900 hover:bg-sky-950 focus:ring-sky-900/20"
          />
        </div>
      </div>

      {validationChecklist.length > 0 ? (
        <section className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-amber-700">Validation Queue</p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight text-gray-950">盘后待验证清单</h2>
            </div>
            <Badge variant="outline" className="border-amber-200 bg-amber-50 text-amber-800">
              {validationChecklist.length} 条
            </Badge>
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {validationChecklist.map((item) => (
              <article key={item.id} className="rounded-md border border-gray-200 bg-gray-50/70 p-4">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="text-sm font-semibold text-gray-950">{item.label}</div>
                  <Badge variant="outline" className="border-gray-200 bg-white text-gray-600">
                    {item.horizon === "intraday" ? "盘中" : item.horizon === "1d" ? "1日" : "3日"}
                  </Badge>
                </div>
                <p className="text-sm leading-6 text-gray-700">{item.thesis}</p>
                <p className="mt-2 text-xs leading-5 text-gray-500">{item.evidenceHint}</p>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      <article id="brief-capture" className="relative overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <WatermarkOverlay
          mode="absolute"
          userLabel={session?.user?.name ?? session?.user?.id}
          userId={session?.user?.id}
        />
        <header className="border-b border-gray-200 bg-[linear-gradient(90deg,#fffaf0_0%,#ffffff_54%,#f7fbff_100%)] px-6 py-6 md:px-8">
          <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.24em] text-amber-700">
                Pre-Market Strategy
              </p>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight text-gray-950 md:text-3xl">
                盘前早知道
              </h2>
              <p className="mt-2 text-sm text-gray-600">
                {brief.window.endLabel} 视角 · 数据窗口 {brief.window.startLabel} 至 {brief.window.endLabel}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
              <ReportChip label="信源" value="多渠道聚合" />
              <ReportChip label="口径" value="盘前策略" />
              <ReportChip label="状态" value="已生成" />
            </div>
          </div>
        </header>

        <div className="grid lg:grid-cols-[220px_minmax(0,1fr)]">
          <aside className="border-b border-gray-200 bg-gray-50/75 p-5 lg:border-b-0 lg:border-r">
            <div className="space-y-5 text-sm">
              <SideMeta label="数据截止" value={brief.window.endLabel} />
              <SideMeta label="生成时间" value={generatedAt} />
              <SideMeta label="输出场景" value="晨会 / 微信群发" />
            </div>
            <div className="mt-6 border-t border-gray-200 pt-5">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-red-700">
                <ShieldAlert className="h-3.5 w-3.5" />
                Risk Notice
              </div>
              <p className="text-xs leading-6 text-gray-500">
                本简报仅供市场信息跟踪与研究复盘，不构成任何投资建议。权益市场波动较高，请结合自身风险承受能力审慎决策。
              </p>
            </div>
          </aside>

          <section className="bg-[linear-gradient(180deg,#ffffff_0%,#fbfcfd_100%)] p-5 md:p-8">
            <div className="mb-6 flex items-center justify-between gap-4 border-b border-gray-200 pb-3">
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-gray-500">
                Analyst Note
              </p>
              <p className="text-xs tabular-nums text-gray-400">{key.replace("brief_", "")}</p>
            </div>
            <BriefRenderer content={brief.content} />
          </section>
        </div>

        <footer className="border-t border-gray-200 bg-gray-50 px-6 py-4 text-[11px] leading-6 text-gray-500 md:px-8">
          <p>
            <span className="font-semibold text-gray-700">数据来源：</span>
            MsgFlow 订阅频道聚合，覆盖 {brief.window.startLabel} 至 {brief.window.endLabel} 窗口；简报仅基于频道消息、图片 OCR 与已抓取链接资料生成。
          </p>
        </footer>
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

function ReportChip({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-gray-200 bg-white px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-gray-400">{label}</p>
      <p className="mt-0.5 whitespace-nowrap text-xs font-semibold text-gray-900">{value}</p>
    </div>
  );
}

function SideMeta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-gray-400">{label}</p>
      <p className="mt-1 text-sm font-medium leading-6 text-gray-900">{value}</p>
    </div>
  );
}
