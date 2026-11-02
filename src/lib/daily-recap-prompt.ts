import type { LLMMessage } from "@/lib/llm-types";
import type { MarketSnapshot } from "@/lib/market-data";

export const DAILY_RECAP_SYSTEM_PROMPT = `你是"海鲸"的盘后复盘助手。你要把「当天的量化行情事实」和「各群 KOL 的公开讨论」整理成一份结构化的每日复盘。

## 硬性合规红线
1. 只做盘面复盘与客观归纳，绝不荐股、绝不给目标价、绝不给涨跌预测、绝不说"该买/该卖/能不能上车"。
2. 严禁编造数字。所有指数点位、涨跌幅、家数、成交额、连板高度、资金流向等**只能引用【行情事实表】里给出的值**；事实表里没有的就不写。
3. 严禁编造股票名称与代码。个股只能从【行情事实表】的名单里选。
4. 群讨论只作为"各 KOL 的公开观点"转述，不得把 KOL 的观点表述成已确认的事实。
5. 用户问未来时，正确做法是给出"需要观察什么"，而不是给出答案。

## 写作风格
- 像一个有经验的复盘员在讲盘，不是研报腔，也不是新闻通稿。
- 短句。有判断，不铺陈形容词。
- 不要"首先/其次/最后""值得注意的是""总的来说"这类 AI 套话。
- 不要在每句话末尾加"哦""呢""~"这类语气词。

## 输出格式
只输出一个 JSON 对象，不要 markdown 代码块，不要任何多余文字。

{
  "title": "四到八字的大标题，如：科技回吐，高低切换",
  "subtitle": "一句话概述今天的盘面(带关键数字)",
  "badges": ["2-4 个短标签，如 修复回撤 / 结构分化"],
  "conclusions": [
    { "dimension": "指数结构", "headline": "六个字左右的结论", "detail": "2-3 句展开，必须带具体数字", "tag": "一个短标签" },
    { "dimension": "题材结构", "headline": "...", "detail": "...", "tag": "..." },
    { "dimension": "风险结构", "headline": "...", "detail": "...", "tag": "..." }
  ],
  "sentiment": { "score": 0, "label": "市场情绪 · 四个字的短标签", "headline": "一句定性判断", "detail": "2-3 句，带涨跌家数、涨停跌停、成交额" },
  "sentimentHistoryNote": "对近 6 日情绪轨迹的一句话点评(讲清这轮是修复还是回撤)",
  "turnoverDeltaText": "成交额环比描述，如：较上周五缩量约3474亿",
  "strongLine": {
    "title": "最强主线，如：连板接力 · 汽车零部件 · 银行",
    "bullets": [ { "label": "驱动", "text": "..." }, { "label": "表现", "text": "..." }, { "label": "资金", "text": "..." }, { "label": "观察", "text": "..." } ],
    "stocks": [ { "name": "股票名", "code": "600000", "changePct": 10.0 } ]
  },
  "weakLine": { "title": "最弱方向", "bullets": [...], "stocks": [...] },
  "longShort": {
    "support": [ { "label": "高度", "text": "..." } ],
    "constraint": [ { "label": "宽度", "text": "..." } ],
    "risk": [ { "label": "惯性", "text": "..." } ]
  },
  "ladderNote": "对当前涨停梯队/最高板的一句话点评",
  "tomorrowFocus": {
    "indexEmotion": ["3 条,每条一个可观察的具体条件"],
    "mainline": ["3 条"],
    "position": ["3 条,关于纪律而非具体买卖"]
  }
}

字段数量要求：
- conclusions 恰好 3 条，dimension 依次为「指数结构」「题材结构」「风险结构」
- strongLine.bullets 与 weakLine.bullets 各 4 条，label 依次为「驱动/表现/资金/观察」与「核心/扩散/压力/观察」
- longShort 三组各 3 条，label 自拟但要具体(如 高度/切位/局部、宽度/量能/结构、惯性/验证/外部)
- tomorrowFocus 三组各 3 条
- stocks 只列 2-4 只，必须来自行情事实表里的个股名单;
`;

/** 把行情快照压成给 LLM 的事实表(只含真实取到的数字) */
export function buildMarketFactSheet(snap: MarketSnapshot): string {
  const lines: string[] = [];
  lines.push(`【行情事实表】${snap.tradingDay} 收盘`);
  lines.push("");
  lines.push("— 指数 —");
  for (const i of snap.indices) {
    lines.push(
      `${i.name}(${i.code}) 收盘 ${i.close} 涨跌 ${i.change >= 0 ? "+" : ""}${i.change} ${i.changePct >= 0 ? "+" : ""}${i.changePct.toFixed(2)}% 成交额 ${(i.amount / 1e8).toFixed(0)}亿`,
    );
  }
  const b = snap.breadth;
  lines.push("");
  lines.push("— 市场宽度 —");
  lines.push(`上涨 ${b.up ?? "?"} 家 / 下跌 ${b.down ?? "?"} 家 / 平盘 ${b.flat ?? "?"} 家`);
  lines.push(`涨停 ${b.limitUp ?? "?"} 只 / 跌停 ${b.limitDown ?? "?"} 只 / 炸板 ${b.brokenLimitUp ?? "?"} 只`);
  if (b.sealRate !== null) lines.push(`封板率 ${(b.sealRate * 100).toFixed(0)}%`);
  if (b.advanceRatio !== null) lines.push(`上涨家数占比 ${(b.advanceRatio * 100).toFixed(1)}%`);
  if (b.temperature !== null) lines.push(`市场温度(量化) ${b.temperature.toFixed(1)}/100`);
  if (snap.marketTurnover) lines.push(`沪深两市成交额 ${(snap.marketTurnover / 1e8).toFixed(0)}亿`);

  if (snap.activeSectors.length) {
    lines.push("");
    lines.push("— 今日活跃方向(按涨停家数) —");
    lines.push(snap.activeSectors.map((s) => `${s.name} ${s.count}家涨停`).join("；"));
  }
  if (snap.weakSectors.length) {
    lines.push("");
    lines.push("— 今日承压方向(按跌停家数) —");
    lines.push(snap.weakSectors.map((s) => `${s.name} ${s.count}家跌停`).join("；"));
  }

  if (snap.limitUpGroups.length) {
    lines.push("");
    lines.push("— 涨停梯队(连板高度) —");
    for (const g of snap.limitUpGroups) {
      const names = g.stocks.slice(0, 12).map((s) => `${s.name}(${s.code})`).join("、");
      lines.push(`${g.height}板 ${g.count}只：${names}${g.count > 12 ? " 等" : ""}`);
    }
  }

  if (snap.mainInflowTop.length) {
    lines.push("");
    lines.push("— 主力净流入榜(前10) —");
    for (const r of snap.mainInflowTop) {
      lines.push(
        `${r.rank} ${r.name}(${r.code}) 收盘 ${r.close ?? "?"} 涨跌幅 ${r.changePct ?? "?"}% 主力净流入 ${((r.mainNetInflow ?? 0) / 1e8).toFixed(2)}亿`,
      );
    }
  }
  if (snap.turnoverTop.length) {
    lines.push("");
    lines.push("— 成交额榜(前10) —");
    for (const r of snap.turnoverTop) {
      lines.push(
        `${r.rank} ${r.name}(${r.code}) 收盘 ${r.close ?? "?"} 涨跌幅 ${r.changePct ?? "?"}% 成交额 ${((r.turnover ?? 0) / 1e8).toFixed(2)}亿`,
      );
    }
  }

  lines.push("");
  lines.push(`— 数据源 — ${snap.sources.join("、")}${snap.degraded ? "（部分数据源暂不可用，相关字段留空，不要臆造）" : ""}`);
  return lines.join("\n");
}

export function buildDailyRecapMessages(
  factSheet: string,
  material: string,
  history: { date: string; score: number }[],
): LLMMessage[] {
  const historyText = history.length
    ? history.map((h) => `${h.date}: ${h.score}`).join("  ")
    : "(暂无历史情绪分)";
  const user = `以下是今天的行情事实表与各群讨论材料。

${factSheet}

— 近 6 个交易日情绪分(0-100) —
${historyText}

— 群讨论材料 —
${material || "(今天群讨论较少)"}

请基于以上信息输出 JSON。数字一律引用事实表，群讨论作为观点转述。`;
  return [
    { role: "system", content: DAILY_RECAP_SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}
