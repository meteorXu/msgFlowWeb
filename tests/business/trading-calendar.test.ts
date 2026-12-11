import assert from "node:assert/strict";
import test from "node:test";
import {
  checkTradingDate,
  filterTradingDates,
  isTradingDate,
  isValidDateLabel,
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

test("an empty calendar fails closed instead of guessing weekdays", () => {
  assert.deepEqual(checkTradingDate("2026-11-09", []), {
    status: "unavailable",
    date: null,
  });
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
