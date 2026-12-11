import assert from "node:assert/strict";
import test from "node:test";
import {
  checkTradingDate,
  filterTradingDates,
  isWeekendDate,
  isTradingDate,
  isValidDateLabel,
  parseEastmoneyTradingDays,
  parseSinaTradingDays,
  parseTencentTradingDays,
  resolveTradingDate,
} from "@/lib/trading-calendar";

const TRADING_DAYS = [
  "2026-11-06",
  "2026-11-09",
  "2026-11-11",
  "2026-11-12",
];

test("strict date labels reject impossible calendar dates", () => {
  assert.equal(isValidDateLabel("2026-11-09"), true);
  assert.equal(isValidDateLabel("2026-02-30"), false);
  assert.equal(isValidDateLabel("2026-11-9"), false);
  assert.equal(isValidDateLabel("not-a-date"), false);
});

test("weekends and mid-week holidays are not trading dates", () => {
  assert.equal(isTradingDate("2026-11-07", TRADING_DAYS), false); // Saturday
  assert.equal(isTradingDate("2026-11-10", TRADING_DAYS), false); // holiday gap
  assert.equal(isTradingDate("2026-11-11", TRADING_DAYS), true);
});

test("archived dates are intersected with the real calendar and sorted", () => {
  assert.deepEqual(
    filterTradingDates(
      [
        "2026-11-09",
        "2026-11-07",
        "2026-11-12",
        "2026-11-09",
        "2026-11-10",
      ],
      TRADING_DAYS,
    ),
    ["2026-11-12", "2026-11-09"],
  );
});

test("calendar providers parse their independent response shapes", () => {
  assert.deepEqual(
    parseEastmoneyTradingDays({
      data: { klines: ["2026-11-11,3000,3010", "2026-11-09,2990,3000"] },
    }),
    ["2026-11-09", "2026-11-11"],
  );
  assert.deepEqual(
    parseTencentTradingDays({
      data: { sh000001: { day: [["2026-11-12", "3010"], ["2026-11-11", "3000"]] } },
    }),
    ["2026-11-11", "2026-11-12"],
  );
  assert.deepEqual(
    parseSinaTradingDays([
      { day: "2026-11-12" },
      { day: "2026-11-11" },
      { open: "3000" },
    ]),
    ["2026-11-11", "2026-11-12"],
  );
});

test("an empty calendar fails closed instead of guessing weekdays", () => {
  assert.deepEqual(checkTradingDate("2026-11-09", []), {
    status: "unavailable",
    date: null,
  });
});

test("calendar outage keeps archived non-weekend dates but not weekends", () => {
  assert.deepEqual(
    filterTradingDates(["2026-11-09", "2026-11-07", "2026-11-10"], []),
    ["2026-11-10", "2026-11-09"],
  );
  assert.equal(isWeekendDate("2026-11-07"), true);
  assert.equal(isWeekendDate("2026-11-09"), false);
});

test("calendar outage only allows an explicitly archived weekday", async () => {
  assert.deepEqual(await resolveTradingDate("2026-11-09", [], async () => true), {
    status: "valid",
    date: "2026-11-09",
  });
  assert.deepEqual(await resolveTradingDate("2026-11-09", [], async () => false), {
    status: "unavailable",
    date: null,
  });
  assert.deepEqual(await resolveTradingDate("2026-11-07", [], async () => true), {
    status: "non_trading",
    date: null,
  });
});

test("a reliable calendar rejects an archived holiday", async () => {
  assert.deepEqual(
    await resolveTradingDate("2026-11-10", TRADING_DAYS, async () => true),
    { status: "non_trading", date: null },
  );
});

test("date parameter states are explicit", () => {
  assert.deepEqual(checkTradingDate(null, TRADING_DAYS), {
    status: "none",
    date: null,
  });
  assert.deepEqual(checkTradingDate("2026-11-09", TRADING_DAYS), {
    status: "valid",
    date: "2026-11-09",
  });
  assert.deepEqual(checkTradingDate("2026/11/09", TRADING_DAYS), {
    status: "invalid",
    date: null,
  });
  assert.deepEqual(checkTradingDate("2026-11-10", TRADING_DAYS), {
    status: "non_trading",
    date: null,
  });
});
