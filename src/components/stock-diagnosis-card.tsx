import type { StockDiagnosis } from "@/lib/stock-diagnosis";

/**
 * 个股 AI 观点体检卡(展示组件)。
 * 站点 FT 报纸风:bg-paper / text-ink / font-serif-cn / ft-red 强调 / § 报头。
 * 根节点带 id,供 SaveImageButton 截图分享。纯展示,无 hooks。
 */

const TEMP_EMOJI: Record<string, string> = {
  很热: "🔥",
  偏热: "🌡️",
  中性: "—",
  偏冷: "❄️",
  分歧大: "⚖️",
};
const HOT = new Set(["很热", "偏热"]);

function SectionLabel({ children, tone }: { children: React.ReactNode; tone: string }) {
  return <h3 className={`mb-2 text-[11px] font-bold uppercase tracking-[0.2em] ${tone}`}>{children}</h3>;
}

export function StockDiagnosisCard({
  data,
  cardId = "stock-diagnosis-card",
}: {
  data: StockDiagnosis;
  cardId?: string;
}) {
  const hot = HOT.has(data.temperature);
  const emoji = TEMP_EMOJI[data.temperature] ?? "—";
  const asOf = data.asOf.replace("T", " ").slice(5, 16);

  return (
    <div id={cardId} className="mx-auto w-full max-w-md bg-paper text-ink ring-1 ring-ink/15">
      {/* 报头 */}
      <div className="border-b-2 border-ink px-5 pb-3 pt-5">
        <div className="flex items-center justify-between">
          <span className="font-display text-sm font-black italic leading-none text-ft-red">§ 观点体检</span>
          <span
            className={`px-2 py-0.5 text-[11px] font-semibold tracking-wider ${
              hot ? "bg-ft-red text-paper" : "border border-ink/30 text-ink-mute"
            }`}
          >
            {emoji} 观点温度 · {data.temperature}
          </span>
        </div>
        <h2 className="mt-2 font-serif-cn text-2xl font-black tracking-tight">{data.stockName}</h2>
        <div className="mt-2.5">
          <div className="h-1.5 w-full bg-paper-tint">
            <div
              className={hot ? "h-full bg-ft-red" : "h-full bg-ink"}
              style={{ width: `${data.temperatureScore}%` }}
            />
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-ink-pale">
            <span>冷清</span>
            <span className="font-semibold text-ink-mute">{data.temperatureScore}</span>
            <span>火热</span>
          </div>
        </div>
      </div>

      {/* 一句话 */}
      <div className="px-5 pt-4">
        <p className="font-serif-cn text-[15px] leading-7 text-ink-soft">{data.summary}</p>
      </div>

      {/* 大佬怎么看 */}
      {data.kolViews.length > 0 && (
        <div className="px-5 pt-4">
          <SectionLabel tone="text-ink-mute">大佬怎么看</SectionLabel>
          <ul className="space-y-2">
            {data.kolViews.map((v, i) => (
              <li key={i} className="flex gap-2 text-sm leading-6">
                <span className="shrink-0 border border-ink/20 px-1.5 py-0.5 text-[11px] font-medium text-ink-mute">
                  {v.who}
                </span>
                <span className="text-ink-soft">{v.view}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 看好的理由 */}
      {data.bullPoints.length > 0 && (
        <div className="px-5 pt-4">
          <SectionLabel tone="text-ink">▲ 提到的看好理由</SectionLabel>
          <ul className="space-y-1.5">
            {data.bullPoints.map((p, i) => (
              <li key={i} className="flex gap-2 text-sm leading-6 text-ink-soft">
                <span className="text-ink-pale">·</span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 风险与分歧 */}
      {data.bearPoints.length > 0 && (
        <div className="px-5 pt-4">
          <SectionLabel tone="text-ft-red">▽ 风险与分歧</SectionLabel>
          <ul className="space-y-1.5">
            {data.bearPoints.map((p, i) => (
              <li key={i} className="flex gap-2 text-sm leading-6 text-ink-soft">
                <span className="text-ft-red/60">·</span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 脚注 + 免责 + 品牌 */}
      <div className="mt-4 border-t border-ink/10 bg-paper-tint px-5 py-3">
        {data.mentionCount > 0 && (
          <p className="text-[11px] text-ink-mute">
            综合近 7 天 {data.channels.length} 个频道 · {data.mentionCount} 条讨论 · 截至 {asOf}
          </p>
        )}
        <p className="mt-1.5 text-[10px] leading-4 text-ink-pale">{data.disclaimer}</p>
        <p className="mt-1.5 font-display text-[11px] font-bold text-ink-mute">海鲸 · msgflow.vip</p>
      </div>
    </div>
  );
}
