import assert from "node:assert/strict";
import test from "node:test";
import {
  parseAuctionBenchmark,
  parseDragonTiger,
} from "@/lib/market-data";

/**
 * The official Tonghuashun service answers with two lists that the product had
 * no source for: the stocks that were strong at the call auction and the
 * seats that moved the day.
 */
test("the auction benchmark parses the stocks that were strong at the auction", () => {
  const rows = parseAuctionBenchmark({
    data: {
      item: [
        { thscode: "600519.SH", ticker: "600519", name: "贵州茅台", auction_pct: 0.35, tags: ["高开", "放量"] },
        { thscode: "002407.SZ", ticker: "002407", name: "多氟多", auction_pct: -1.2, tags: [] },
        { thscode: "", ticker: "", name: "没有代码" },
      ],
    },
  });

  assert.equal(rows.length, 2);
  assert.equal(rows[0]?.code, "600519");
  assert.equal(rows[0]?.name, "贵州茅台");
  assert.equal(rows[0]?.auctionPct, 0.35);
  assert.deepEqual(rows[0]?.tags, ["高开", "放量"]);
  assert.equal(rows[1]?.auctionPct, -1.2);
});

test("the dragon tiger list parses the stocks and the seats", () => {
  const { stocks, hotMoney } = parseDragonTiger({
    data: {
      stock_items: [
        {
          thscode: "002407.SZ",
          ticker: "002407",
          name: "多氟多",
          change: 0.09994,
          net_value: 1786253128.23,
          net_rate: 0.11901893,
          buy_value: 2674755016.05,
          sell_value: 888501887.82,
          limit_reason: "半导体级氢氟酸涨价",
          range_days: 3,
          org_net_value: 120000000,
          hot_money_net_value: 90000000,
        },
      ],
      hot_money_items: [
        {
          name: "章盟主",
          buying: 150000000,
          rows: [{ ticker: "002407", name: "多氟多", hot_money_item_net_value: 90000000 }],
        },
      ],
    },
  });

  assert.equal(stocks.length, 1);
  assert.equal(stocks[0]?.code, "002407");
  assert.equal(stocks[0]?.name, "多氟多");
  // The change comes as a ratio and is rendered as a percentage.
  assert.ok(Math.abs((stocks[0]?.changePct ?? 0) - 9.994) < 0.001);
  assert.equal(stocks[0]?.netValue, 1786253128.23);
  assert.equal(stocks[0]?.limitReason, "半导体级氢氟酸涨价");
  assert.equal(stocks[0]?.rangeDays, 3);
  assert.equal(stocks[0]?.orgNetValue, 120000000);

  assert.equal(hotMoney.length, 1);
  assert.equal(hotMoney[0]?.name, "章盟主");
  assert.equal(hotMoney[0]?.netValue, 150000000);
  assert.equal(hotMoney[0]?.stocks[0]?.code, "002407");
});

test("an empty or broken answer is an empty list, never a crash", () => {
  assert.deepEqual(parseAuctionBenchmark(null), []);
  assert.deepEqual(parseAuctionBenchmark({ data: {} }), []);
  assert.deepEqual(parseDragonTiger({ data: null }), { stocks: [], hotMoney: [] });
  assert.deepEqual(parseDragonTiger({ data: { stock_items: "not an array" } }), {
    stocks: [],
    hotMoney: [],
  });
});
