import assert from "node:assert/strict";
import test from "node:test";
import { parseQuoteDate } from "@/lib/market-data";
import {
  RECAP_KOL_REFRESH_WINDOW_END_HOUR,
  RECAP_KOL_REFRESH_WINDOW_START_HOUR,
  inKolRefreshWindow,
  isDegenerateRecap,
} from "@/lib/daily-recap";

test("parseQuoteDate reads the trading date out of a Tencent quote timestamp", () => {
  assert.equal(parseQuoteDate("20261028161400"), "2026-10-28");
  assert.equal(parseQuoteDate("20261105"), "2026-11-05");
});

test("parseQuoteDate returns null for junk", () => {
  assert.equal(parseQuoteDate(undefined), null);
  assert.equal(parseQuoteDate(""), null);
  assert.equal(parseQuoteDate("not-a-date"), null);
});

test("the refresh window covers post-close until the next open", () => {
  const at = (hour: number) => {
    // 北京时间 hour 点 -> UTC 时刻
    const utc = Date.UTC(2026, 10, 5, hour - 8, 0, 0);
    return new Date(utc);
  };
  // 收盘后到次日开盘前：16:00-23:59 与 00:00-08:59
  assert.equal(inKolRefreshWindow(at(16)), true);
  assert.equal(inKolRefreshWindow(at(18)), true);
  assert.equal(inKolRefreshWindow(at(23)), true);
  assert.equal(inKolRefreshWindow(at(0)), true);
  assert.equal(inKolRefreshWindow(at(6)), true);
  assert.equal(inKolRefreshWindow(at(8)), true);
  // 开盘后到收盘前不刷新
  assert.equal(inKolRefreshWindow(at(9)), false);
  assert.equal(inKolRefreshWindow(at(11)), false);
  assert.equal(inKolRefreshWindow(at(15)), false);
});

test("the refresh window boundaries match the documented hours", () => {
  assert.equal(RECAP_KOL_REFRESH_WINDOW_START_HOUR, 16);
  assert.equal(RECAP_KOL_REFRESH_WINDOW_END_HOUR, 9);
});

test("a recap with no conclusions is treated as broken", () => {
  // 提示词要求 conclusions 恰好 3 条。一条都没有 = 生成时被截断或解析失败，
  // 落下来的是一份"看起来成功、其实空的"报告 —— 比没有报告更糟。
  const base = {
    date: "2026-11-06",
    conclusions: [],
    kolInsights: [],
  } as unknown as Parameters<typeof isDegenerateRecap>[0];

  assert.equal(isDegenerateRecap(base), true);
  assert.equal(
    isDegenerateRecap({ ...base, conclusions: [{ headline: "x" }] } as never),
    false,
  );
  // 有群内观点、但叙事还是空的 —— 依然是坏的。
  // 2026-11-06 那份就是这样：观点刷新先跑完填了 10 条观点，叙事的 0 条结论
  // 就被掩盖了，修复接口一直判定它"健康"。
  assert.equal(
    isDegenerateRecap({ ...base, kolInsights: [{ channel: "c" }] } as never),
    true,
  );
  assert.equal(isDegenerateRecap(null), false);
});
