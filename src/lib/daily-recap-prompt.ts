import type { LLMMessage } from "@/lib/llm-types";
import type { MarketSnapshot } from "@/lib/market-data";

export const DAILY_RECAP_SYSTEM_PROMPT = `你是"海鲸"的盘后复盘助手。你要把「当天的量化行情事实」和「各群 KOL 的公开讨论」整理成一份结构化的每日复盘。

## 硬性合规红线
1. 只做盘面复盘与客观归纳，绝不荐股、绝不给目标价、绝不给涨跌预测、绝不说"该买/该卖/能不能上车"。
2. 严禁编造数字。所有指数点位、涨跌幅、家数、成交额、连板高度、资金流向等**只能引用【行情事实表】里给出的值**；事实表里没有的就不写。
3. 严禁编造股票名称与代码。个股只能从【行情事实表】的名单里选。
4. 群讨论只作为"各 KOL 的公开观点"转述，不得把 KOL 的观点表述成已确认的事实。
5. 用户问未来时，正确做法是给出"需要观察什么"，而不是给出答案。
6. 引用【行情事实表】里的「竞价风向标」「龙虎榜」「龙虎榜游资席位」时（这三块来自同花顺金融数据），
   必须在用到的那句里注明来源，例如"（来源:同花顺金融数据）"。其他行情事实不用署名。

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
  },
  "kolInsights": [
    { "channel": "频道名", "viewpoint": "这条观点的要点，一句话，必须来自群讨论原文", "tone": "偏多|偏空|中性|分歧", "mentions": 1 }
  ]
}

字段数量要求：
- conclusions 恰好 3 条，dimension 依次为「指数结构」「题材结构」「风险结构」
- strongLine.bullets 与 weakLine.bullets 各 4 条，label 依次为「驱动/表现/资金/观察」与「核心/扩散/压力/观察」
- longShort 三组各 3 条，label 自拟但要具体(如 高度/切位/局部、宽度/量能/结构、惯性/验证/外部)
- tomorrowFocus 三组各 3 条
- stocks 只列 2-4 只，必须来自行情事实表里的个股名单;
- kolInsights 最多 10 条，按被提及次数从多到少排；必须是群讨论里的真实观点，
  不要复述行情事实表里已有的数字，也不要写"群内讨论认为"这类空话;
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

  if (snap.auctionBenchmark.length) {
    lines.push("");
    lines.push("— 竞价风向标(集合竞价，来源:同花顺金融数据) —");
    for (const row of snap.auctionBenchmark.slice(0, 12)) {
      lines.push(
        `${row.name}(${row.code}) 竞价 ${row.auctionPct === null ? "?" : `${row.auctionPct >= 0 ? "+" : ""}${row.auctionPct.toFixed(2)}%`}` +
          `${row.tags.length ? ` ${row.tags.join("/")}` : ""}`,
      );
    }
  }

  if (snap.dragonTiger.length) {
    lines.push("");
    lines.push("— 龙虎榜(净买入前10，来源:同花顺金融数据) —");
    for (const row of snap.dragonTiger.slice(0, 10)) {
      lines.push(
        `${row.name}(${row.code}) 涨跌幅 ${row.changePct === null ? "?" : `${row.changePct.toFixed(2)}%`} ` +
          `净买入 ${((row.netValue ?? 0) / 1e8).toFixed(2)}亿` +
          `${row.orgNetValue ? ` 机构净买入 ${(row.orgNetValue / 1e8).toFixed(2)}亿` : ""}` +
          `${row.limitReason ? ` 原因:${row.limitReason}` : ""}`,
      );
    }
  }

  if (snap.hotMoneySeats.length) {
    lines.push("");
    lines.push("— 龙虎榜游资席位(净买入前8，来源:同花顺金融数据) —");
    for (const seat of snap.hotMoneySeats.slice(0, 8)) {
      const names = seat.stocks.slice(0, 5).map((s) => s.name).join("、");
      lines.push(
        `${seat.name} 合计净买入 ${((seat.netValue ?? 0) / 1e8).toFixed(2)}亿${names ? ` (${names})` : ""}`,
      );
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

/**
 * 大V观点的**增量**刷新提示词。
 *
 * 为什么要单独一套：复盘里只有大V观点会变 —— 行情事实收盘后就定了，
 * 但收评到次日开盘前各群还会持续聊复盘。
 *
 * 如果每次都重新生成整份报告，输入就得把整个交易日的材料再发一遍
 * （实测 ~9 万 token）。这里只发「上次刷新之后新增的讨论」，
 * 加上已有的观点清单让模型做合并，输出也只有那一份清单。
 * 单次刷新的输入因此从 ~9 万降到 ~2-3 万 token。
 */
export const KOL_REFRESH_SYSTEM_PROMPT = `你是"海鲸"的复盘助手，负责维护一份交易日复盘里的「大V观点」清单。

## 硬性合规红线
1. 只转述各 KOL 的公开观点，绝不荐股、绝不给目标价、绝不给涨跌预测。
2. 严禁编造：每一条观点都必须能在给出的群讨论材料里找到出处。
3. 观点是 KOL 的看法，不是已确认的事实 —— 不得改写成结论。

## 写作风格
- 短句，一句话一个要点，不要复述行情数字。
- 不要"群内讨论认为""有观点认为"这类空话，直接说谁说了什么。

只输出 JSON 对象，不要 markdown 代码块，不要多余文字：

{
  "kolInsights": [
    { "channel": "频道名", "viewpoint": "这条观点的要点，一句话", "tone": "偏多|偏空|中性|分歧", "mentions": 1 }
  ]
}

要求：
- 输出的是**合并后**的完整清单，不是只有新增的部分。
- 同一条观点被多个频道提到时，合并成一条，mentions 累加。
- 最多 10 条，按 mentions 从多到少排。
- 没有新增观点时，原样返回已有清单，mentions 不变。`;

export function buildKolRefreshMessages(params: {
  date: string;
  existing: {
    channel: string;
    viewpoint: string;
    tone: string;
    mentions: number;
  }[];
  material: string;
}): LLMMessage[] {
  const existingText = params.existing.length
    ? params.existing
        .map(
          (item, index) =>
            `${index + 1}. [${item.channel}·${item.tone}·${item.mentions}次] ${item.viewpoint}`,
        )
        .join("\n")
    : "(还没有观点)";

  const user = `复盘日期：${params.date}

— 已有观点清单（需要合并，不要丢掉）—
${existingText}

— 上次刷新之后新增的群讨论 —
${params.material || "(这段时间没有新的讨论)"}

请输出合并后的完整观点清单。只输出 JSON。`;

  return [
    { role: "system", content: KOL_REFRESH_SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}
