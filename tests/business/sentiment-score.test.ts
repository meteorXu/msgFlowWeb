import assert from "node:assert/strict";
import test from "node:test";
import { computeSentimentScore } from "@/lib/sentiment-score";
import { parseLimitUpStatistics } from "@/lib/market-data";

/**
 * The temperature of the day: the temperature of the market, refined by the
 * structure that the official service publishes.
 */
test("a day that looks ordinary keeps the score of the market", () => {
  const result = computeSentimentScore({
    temperature: 40,
    advanceRatio: 0.5,
    sealRate: 0.6,
    promotionRate: 0.35,
    maxBoardHeight: 4,
  });

  assert.equal(result.score, 40);
  assert.equal(result.base, 40);
});

test("a strong short term mood lifts the score", () => {
  const result = computeSentimentScore({
    temperature: 40,
    advanceRatio: 0.72,
    sealRate: 0.85,
    promotionRate: 0.62,
    maxBoardHeight: 7,
  });

  assert.ok(result.score > 40, `the score should rise: ${result.score}`);
  // The correction is bounded, so a crazy day cannot leave the scale.
  assert.ok(result.score <= 60, `the correction is bounded: ${result.score}`);
  const labels = result.factors.map((factor) => factor.label);
  assert.deepEqual(labels, ["连板晋级", "封板率", "最高连板", "上涨占比"]);
});

test("a weak short term mood pulls the score down", () => {
  const result = computeSentimentScore({
    temperature: 55,
    advanceRatio: 0.28,
    sealRate: 0.32,
    promotionRate: 0.08,
    maxBoardHeight: 2,
  });

  assert.ok(result.score < 55, `the score should fall: ${result.score}`);
  assert.ok(result.score >= 40, `the correction is bounded: ${result.score}`);
});

test("the factors are readable and the missing ones are simply not there", () => {
  const result = computeSentimentScore({
    temperature: 50,
    advanceRatio: null,
    sealRate: null,
    promotionRate: 0.6,
    maxBoardHeight: null,
  });

  assert.equal(result.factors.length, 1);
  assert.equal(result.factors[0]?.label, "连板晋级");
  assert.equal(result.factors[0]?.detail, "60%");
  assert.ok((result.factors[0]?.points ?? 0) > 0);
});

test("the limit up statistics carry the promotion rate of the market", () => {
  const stats = parseLimitUpStatistics({
    trade_date: "2026-12-16",
    seal_rate: 0.6478,
    open_stock_count: 25,
    limit_up_stock_count: 46,
    touched_limit_up_stock_count: 71,
    page_boards: [
      { board_level: "one", stock_count: 28, promotion_rate: null },
      { board_level: "two", stock_count: 14, promotion_rate: 0.25 },
      { board_level: "three", stock_count: 1, promotion_rate: 0.13 },
      { board_level: "five_plus", stock_count: 3, promotion_rate: 0.75 },
    ],
    exact_boards: [
      { board_num: 6, stock_count: 2 },
      { board_num: 2, stock_count: 14 },
    ],
  });

  assert.equal(stats?.sealRate, 0.6478);
  assert.equal(stats?.openStockCount, 25);
  assert.equal(stats?.limitUpStockCount, 46);
  assert.equal(stats?.maxBoardHeight, 6);
  // The rate of the market is the weighted mean of the levels that have one:
  // (0.25 * 14 + 0.13 * 1 + 0.75 * 3) / 18
  const expected = (0.25 * 14 + 0.13 * 1 + 0.75 * 3) / 18;
  assert.ok(Math.abs((stats?.promotionRate ?? 0) - expected) < 1e-9);
  assert.equal(stats?.boards.length, 4);
});

test("a broken answer is no statistics", () => {
  assert.equal(parseLimitUpStatistics(null), null);
});
