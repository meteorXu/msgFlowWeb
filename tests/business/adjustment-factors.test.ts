import assert from "node:assert/strict";
import test from "node:test";
import {
  applyCorporateAction,
  hithinkCode,
  parseAdjustmentEvents,
} from "@/lib/adjustment-factors";

/**
 * On the ex day the price drops by the dividend and by the bonus shares. The
 * holder gets the dividend and the bonus shares, so the drop is not a loss of
 * the account.
 */
test("the corporate actions of a code parse into the ex day", () => {
  const events = parseAdjustmentEvents({
    item: [
      { ex_date_ms: 1766073600000, dividend_per_share: 23.957, per_share_bonus: 0 },
      { ex_date_ms: 1437062400000, dividend_per_share: 4.374, per_share_bonus: 0.1 },
    ],
  });

  assert.equal(events.length, 2);
  // The ex date is the Shanghai midnight of that day: the timestamp of
  // 2025-12-19 00:00 +08:00 is 2025-12-18 16:00 UTC.
  assert.equal(events[0]?.exDate, "2025-12-19");
  assert.equal(events[0]?.dividendPerShare, 23.957);
  assert.equal(events[1]?.perShareBonus, 0.1);
});

test("a cash dividend goes to the account and lowers the cost", () => {
  const position = { qty: 1000, avgCost: 20 };
  const { dividendCash } = applyCorporateAction(position, {
    exDate: "2025-12-18",
    dividendPerShare: 0.5,
    perShareBonus: 0,
  });

  assert.equal(dividendCash, 500);
  assert.equal(position.qty, 1000);
  assert.ok(Math.abs(position.avgCost - 19.5) < 1e-9);
});

test("a bonus adds the shares and dilutes the cost", () => {
  const position = { qty: 1000, avgCost: 10 };
  const { dividendCash } = applyCorporateAction(position, {
    exDate: "2026-10-12",
    dividendPerShare: 1.5,
    perShareBonus: 0.4,
  });

  assert.equal(position.qty, 1400);
  assert.equal(dividendCash, 1500);
  // (1000 * 10 - 1500) / 1400
  assert.ok(Math.abs(position.avgCost - (10000 - 1500) / 1400) < 1e-9);
});

test("the official code carries the exchange of the ticker", () => {
  assert.equal(hithinkCode("600519"), "600519.SH");
  assert.equal(hithinkCode("000001"), "000001.SZ");
  assert.equal(hithinkCode("301218"), "301218.SZ");
  assert.equal(hithinkCode("688981"), "688981.SH");
});

test("a broken answer is an empty list", () => {
  assert.deepEqual(parseAdjustmentEvents(null), []);
  assert.deepEqual(parseAdjustmentEvents({ item: "not an array" }), []);
});
