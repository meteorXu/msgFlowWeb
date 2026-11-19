import assert from "node:assert/strict";
import test from "node:test";
import {
  TERM_ACTIONS,
  TERM_WEIGHTS,
  detectTradingSignals,
  findTradingHighlightRanges,
  isPlanAction,
  isTradeAction,
  isUpcomingTradingDay,
} from "@/lib/trading-signal";

test("an explicit buy is detected", () => {
  const signal = detectTradingSignals("今天买入北方华创 002371，成本 38.5");
  assert.ok(signal);
  assert.equal(signal?.action, "buy");
  assert.ok(signal?.matched.includes("买入"));
});

test("an explicit sell is detected", () => {
  const signal = detectTradingSignals("减仓 600519，兑现一部分");
  assert.ok(signal);
  assert.equal(signal?.action, "sell");
});

test("watch terms map to watch, not to a trade", () => {
  const signal = detectTradingSignals("降低关注度，先看看再说");
  assert.ok(signal);
  assert.equal(signal?.action, "watch");
  assert.equal(isTradeAction(signal!.action), false);
});

test("negation cancels the action", () => {
  assert.equal(detectTradingSignals("不加仓了"), null);
  assert.equal(detectTradingSignals("没买入"), null);
  assert.equal(detectTradingSignals("别追高"), null);
  assert.equal(detectTradingSignals("不再买"), null);
});

test("a bare 加 only counts when a stock is mentioned nearby", () => {
  // 有股票指代 -> 是信号
  const withStock = detectTradingSignals("加 600519");
  assert.ok(withStock);
  assert.equal(withStock?.action, "buy");

  // 没有股票指代 -> 是噪音
  assert.equal(detectTradingSignals("加个好友聊聊"), null);
  assert.equal(detectTradingSignals("今天加满班了"), null);
});

test("a bare 减 only counts when a stock is mentioned nearby", () => {
  const withStock = detectTradingSignals("减 002371 一点");
  assert.ok(withStock);
  assert.equal(withStock?.action, "sell");
  assert.equal(detectTradingSignals("减少废话"), null);
});

test("board language is its own category", () => {
  const signal = detectTradingSignals("这票首板了，明天看接力");
  assert.ok(signal);
  assert.equal(signal?.action, "board");
});

test("longer terms win over their single-character prefixes", () => {
  // 加仓 不应该被拆成 加
  const signal = detectTradingSignals("加仓 600519");
  assert.equal(signal?.action, "buy");
  assert.ok(signal?.matched.includes("加仓"));
  assert.ok(!signal?.matched.includes("加"));
});

test("plain market commentary is not a signal", () => {
  assert.equal(detectTradingSignals("今天大盘震荡，创业板指涨了 1.2%"), null);
  assert.equal(detectTradingSignals("北向资金净流入 30 亿"), null);
});

test("highlight ranges point at the matched word", () => {
  const text = "今天买入北方华创 002371";
  const { ranges, signal } = findTradingHighlightRanges(text);
  assert.ok(signal);
  assert.ok(ranges.length > 0);
  const hit = ranges[0];
  assert.equal(text.slice(hit.start, hit.end), "买入");
});

test("highlight offsets survive whitespace normalization", () => {
  // 调用方会用同一套 normalizeHtmlWhitespace 计算偏移，偏移必须对得上
  const text = "买入  600519   加仓";
  const { ranges } = findTradingHighlightRanges(text);
  assert.ok(ranges.length > 0);
  for (const range of ranges) {
    assert.ok(range.start >= 0 && range.end <= text.length);
  }
});

test("半路 counts as a buy and 取关 as a sell", () => {
  // 「半路」= 半路买入（涨了一段才上车）；「取关」= 全部卖出
  assert.equal(detectTradingSignals("半路进了 600519")?.action, "buy");
  assert.equal(detectTradingSignals("取关走人，002371 清了")?.action, "sell");
});


test("every term in the vocabulary has an action mapping", () => {
  // 踩过的坑：把「半路」「取关」加进词表却忘了加 action 映射，
  // 它们就被当成"仓位"类，方向整个反了。
  const missing = Object.keys(TERM_WEIGHTS).filter(
    (term) => !TERM_ACTIONS[term],
  );
  assert.deepEqual(missing, []);
});

// --- 复盘 / 盘前计划 ---------------------------------------------------

test("明日思路 is a plan, not an intraday trade", () => {
  const signal = detectTradingSignals("明日思路：低吸北方华创 002371");
  assert.ok(signal);
  assert.equal(signal?.action, "plan");
  assert.ok(signal?.matched.includes("明日思路"));
});

test("a plan marker outranks the intraday trade inside it", () => {
  // 「明日思路：明天买入 600519」说的是计划，不是今天的操作。
  // 判成买入会让人以为已经成交。
  const signal = detectTradingSignals("明日思路：明天买入 600519");
  assert.equal(signal?.action, "plan");
});

test("复盘 is its own category", () => {
  const signal = detectTradingSignals("今日复盘：大盘缩量，题材轮动加快");
  assert.ok(signal);
  assert.equal(signal?.action, "review");
});

test("every plan heading the group uses is recognized", () => {
  for (const phrase of [
    "明日思路",
    "明日计划",
    "明天思路",
    "全天思路",
    "盘前思路",
  ]) {
    const signal = detectTradingSignals(`${phrase}：低吸 600519`);
    assert.ok(signal, `${phrase} 应该被识别`);
    assert.equal(signal?.action, "plan", `${phrase} 应该归到盘前计划`);
  }
  // 「复盘」是回头看，单独一档
  assert.equal(detectTradingSignals("复盘：低吸 600519")?.action, "review");
});

test("a bare 策略 needs a plan context to count", () => {
  // 单独的「策略」说明不了什么
  assert.equal(detectTradingSignals("这个策略不错"), null);
  // 有上下文才算盘前计划
  assert.equal(detectTradingSignals("明日策略：低吸 600519")?.action, "plan");
});

test("a plan message is not counted as a trade action", () => {
  // 当日买卖操作那一栏只收真的买卖
  const signal = detectTradingSignals("明日计划：明天卖出 600519");
  assert.equal(signal?.action, "plan");
  assert.equal(isTradeAction(signal!.action), false);
});

test("an intraday trade without a plan marker stays a trade", () => {
  assert.equal(detectTradingSignals("今天买入 600519")?.action, "buy");
  // 「明天看接力」不是盘前计划 —— 只是顺口提了一句明天
  assert.equal(detectTradingSignals("这票首板了，明天看接力")?.action, "board");
});

test("plan highlights point at the plan words", () => {
  const text = "明日思路：明天买入 600519";
  const { ranges, signal } = findTradingHighlightRanges(text);
  assert.equal(signal?.action, "plan");
  assert.ok(ranges.length > 0);
  assert.equal(text.slice(ranges[0].start, ranges[0].end), "明日思路");
});

// --- 周几思路 / 标的 / 日期+策略 ----------------------------------------

// 参考时间：2026-11-09 22:16 北京 = 14:16 UTC
const REF_1109_2216 = new Date("2026-11-09T14:16:00Z");
// 2026-11-10 00:11 北京 = 2026-11-09 16:11 UTC
const REF_1110_0011 = new Date("2026-11-09T16:11:00Z");

test("周X思路 is a plan", () => {
  const signal = detectTradingSignals("周二思路 订阅 本轮情绪上升小周期", {
    reference: REF_1110_0011,
  });
  assert.equal(signal?.action, "plan");
});

test("周X计划 and 周X打法 are plans, 周X复盘 is a review", () => {
  assert.equal(detectTradingSignals("周三计划 本周节奏", { reference: REF_1109_2216 })?.action, "plan");
  assert.equal(detectTradingSignals("周五打法 本周节奏", { reference: REF_1109_2216 })?.action, "plan");
  assert.equal(detectTradingSignals("周末复盘 本周节奏", { reference: REF_1109_2216 })?.action, "review");
});

test("标的：xxx starts a plan list", () => {
  const signal = detectTradingSignals(
    "晚上简单说两句。标的：阳光照明，围绕恐慌杀跌略低于预期",
    { reference: REF_1109_2216 },
  );
  assert.equal(signal?.action, "plan");
});

test("a bare 标的 in intraday chatter is not a plan", () => {
  assert.equal(detectTradingSignals("这个标的不错，走出来了"), null);
});

test("11.10 策略 is a plan for the upcoming session", () => {
  const signal = detectTradingSignals(
    "23:35 2026年11月9日 23:35 11.10 策略 1. 闽发尾盘抢跑说明资金还是很畏惧七板的高度",
    { reference: REF_1109_2216 },
  );
  assert.equal(signal?.action, "plan");
});

test("11月10日 策略 is a plan too", () => {
  const signal = detectTradingSignals("11月10日 策略 明天重点看二进三梯队", {
    reference: REF_1109_2216,
  });
  assert.equal(signal?.action, "plan");
});

test("the posting timestamp is not mistaken for a plan date", () => {
  // 「2026年11月9日 23:35」后面跟的是时间，不是计划词
  const signal = detectTradingSignals("2026年11月9日 23:35 今天大盘震荡", {
    reference: REF_1109_2216,
  });
  assert.notEqual(signal?.action, "plan");
});

test("a date in the past is a review, not a plan", () => {
  // 11.05 已经过去了
  const signal = detectTradingSignals("11.05 策略 上周做的", { reference: REF_1109_2216 });
  assert.notEqual(signal?.action, "plan");
});

test("a future marker turns a trade into a plan", () => {
  assert.equal(detectTradingSignals("明日清仓即可", { reference: REF_1109_2216 })?.action, "plan");
  assert.equal(detectTradingSignals("明天买入 600519", { reference: REF_1109_2216 })?.action, "plan");
  // 但「今天买入」还是已经成交的动作
  assert.equal(detectTradingSignals("今天买入 600519", { reference: REF_1109_2216 })?.action, "buy");
});

test("board talk is not re-scoped by a future marker", () => {
  assert.equal(
    detectTradingSignals("这票首板了，明天看接力", { reference: REF_1109_2216 })?.action,
    "board",
  );
});

test("isUpcomingTradingDay only accepts the next few days", () => {
  const ref = new Date("2026-11-09T08:00:00Z"); // 11-09 16:00 北京
  assert.equal(isUpcomingTradingDay({ month: 11, day: 9 }, ref), true);
  assert.equal(isUpcomingTradingDay({ month: 11, day: 10 }, ref), true);
  assert.equal(isUpcomingTradingDay({ month: 11, day: 12 }, ref), true);
  assert.equal(isUpcomingTradingDay({ month: 11, day: 13 }, ref), false);
  assert.equal(isUpcomingTradingDay({ month: 11, day: 5 }, ref), false);
  // 跨年：12-30 说的「1.2」指的是下一年
  const dec = new Date("2026-12-30T08:00:00Z");
  assert.equal(isUpcomingTradingDay({ month: 1, day: 2 }, dec), true);
});

test("吸了 / 回补 are buy signals", () => {
  // 2026-11-10 09:50「吸了一点点隧原科技」
  // 注意：买卖这类强动作必须**有标的依据**（同句或前文里有股票），
  // 否则「他买了就能拉红」这种也会被当成买卖。
  assert.equal(detectTradingSignals("吸了一点点北方华创")?.action, "buy");
  assert.equal(detectTradingSignals("回补了一点仓位 北方华创")?.action, "buy");
});

test("减一半 is a sell signal", () => {
  // 2026-11-10 09:33「乐鑫科技减一半」
  assert.equal(detectTradingSignals("乐鑫科技减一半")?.action, "sell");
  assert.equal(detectTradingSignals("沐曦减了一半")?.action, "sell");
});

test("买点 / 短线关注 are buy signals", () => {
  // 「这里有个买点」没有标的 —— 不算买卖了（见「强动作要有标的依据」）
  assert.equal(detectTradingSignals("这里有个买点"), null);
  assert.equal(detectTradingSignals("这里有个买点 北方华创")?.action, "buy");
  assert.equal(detectTradingSignals("三维tx，慈文cm 短线关注")?.action, "buy");
});

test("加到 X 成 and 进 X% are buy signals", () => {
  assert.equal(detectTradingSignals("加到三成")?.action, "buy");
  assert.equal(detectTradingSignals("精智达进20%")?.action, "buy");
});

test("加到 and 进 only count when a position follows", () => {
  // 「加到微信」「进步」不是交易动作
  assert.equal(detectTradingSignals("加到微信聊"), null);
  assert.equal(detectTradingSignals("今天进步很大"), null);
});

test("单独一个 s 是卖出（龙江交通，5.12 s）", () => {
  // 2026-11-18 11:15：群里只发「龙江交通，5.12 s」，s = sell，属于确定信号
  const signal = detectTradingSignals("龙江交通，5.12 s");
  assert.ok(signal);
  assert.equal(signal?.action, "sell");
  assert.ok(signal?.matched.includes("s"));
});

test("s 必须独立成词：3s / ST / RS 不算卖出", () => {
  assert.equal(detectTradingSignals("北方华创 002371，3s"), null);
  assert.equal(detectTradingSignals("北方华创 002371，ST板块"), null);
  assert.equal(detectTradingSignals("北方华创 002371，RS排名靠前"), null);
});

test("链接里的 s 不算卖出", () => {
  // 平台对链接最敏感 —— 链接里的 s 不能被当成卖出信号
  assert.equal(
    detectTradingSignals("北方华创 002371，详情看 https://x.com/s 这个页面"),
    null,
  );
});

test("没有股票指代的 s 不算卖出", () => {
  // 「今天就 s 了」—— 今天国际 是个真股票，但「今天」在句中不是标的
  assert.equal(detectTradingSignals("今天就 s 了"), null);
});

test("翘跌停是买入（跌停价买进去）", () => {
  // 2026-11-19 10:21「跌停翘了浙文影业」—— 跌停撬开就是跌停价买入
  const signal = detectTradingSignals("【老师】跌停翘了浙文影业。");
  assert.ok(signal);
  assert.equal(signal?.action, "buy");
  assert.ok(signal?.matched.some((w) => w.includes("跌停翘")));
});

test("翘跌停的各种写法都算买入", () => {
  // 买卖强动作要有标的依据 —— 所以每条都带个股票名
  for (const text of [
    "翘跌停的核心是九阳股份",
    "浙文影业跌停翘了",
    "已经翘了跌停 浙文影业",
    "跌停撬开了 浙文影业",
  ]) {
    const signal = detectTradingSignals(text);
    assert.equal(signal?.action, "buy", text);
  }
});

test("研报类消息被认出来（不进盘前计划/盘中交易/盘后复盘）", () => {
  // 用户给的例子（2026-11-19）
  const samples = [
    "【天风医药杨松团队】和黄医药：索乐匹尼布双适应症获批，HMPL-A830临床前疗效突出\n事件：11月19日，公司索乐匹尼布获国家药监局批准上市",
    "【中信证券互联网&新零售】满帮集团（YMM.N）2026Q3业绩速览\n核心财务：2026Q3，公司实现营收35.86亿元（yoy 6.8%）",
    "🔥【国金商社】弱市下韧性十足，继续推荐酒店板块\n📈我们继续看好推荐酒店，预计酒店是明年增长确定性最高的板块之一。",
    "【国泰海通计算机】广立：助力国产芯片自立自强",
    "兔宝宝深度报告： 板材龙头穿越周期，高质量经营再现长期价值",
    "#拼多多26Q3业绩速览：国际业务增长与商业化兑现的再平衡",
  ];
  for (const text of samples) {
    const signal = detectTradingSignals(text);
    assert.equal(signal?.action, "research", text.slice(0, 24));
  }
});

test("研报不是买卖信号也不是盘前计划", () => {
  // 研报里写「买入评级」「目标价」—— 那不是交易动作
  const signal = detectTradingSignals("【天风证券】某某：维持买入评级，目标价 30 元，盈利预测上调");
  assert.equal(signal?.action, "research");
  assert.equal(isTradeAction(signal!.action), false);
  assert.equal(isPlanAction(signal!.action), false);
});

test("日常聊天里的「等研报出来」不算研报", () => {
  // 二档词单独出现有歧义，要两个才认
  assert.equal(detectTradingSignals("等研报出来再看吧"), null);
  assert.equal(detectTradingSignals("这只票评级很高啊"), null);
});
