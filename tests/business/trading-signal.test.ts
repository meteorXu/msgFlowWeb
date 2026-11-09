import assert from "node:assert/strict";
import test from "node:test";
import {
  TERM_ACTIONS,
  TERM_WEIGHTS,
  detectTradingSignals,
  findTradingHighlightRanges,
  isTradeAction,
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
