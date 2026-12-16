import assert from "node:assert/strict";
import test from "node:test";
import {
  checkTradingDate,
  filterTradingDates,
  isWeekendDate,
  isTradingDate,
  isValidDateLabel,
  parseEastmoneyTradingDays,
  parseHithinkTradingDays,
  parseSinaTradingDays,
  parseTencentTradingDays,
  resolveTradingDate,
  CALENDAR_PROVIDERS,
  parseCalendarPayload,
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

test("the official calendar answers with the trading days themselves", () => {
  // The envelope decides: HTTP 200 with a business code that is not zero is a
  // failure, not a calendar.
  assert.deepEqual(
    parseHithinkTradingDays({
      code: 0,
      data: {
        item: [
          { date_ms: 1765814400000, date: "20251216" },
          { date_ms: 1765900800000, date: "20251217" },
          { date: "2025121" },
          { nothing: true },
        ],
      },
    }),
    ["2025-12-16", "2025-12-17"],
  );
  assert.deepEqual(parseHithinkTradingDays({ code: 2003, data: null }), []);
  assert.deepEqual(parseHithinkTradingDays({ code: 0, data: { item: [] } }), []);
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

test("the calendar providers use endpoints that still answer", () => {
  // The `fqkline/get` route answers `{"msg":"param error"}` and the
  // `quotes.sina.cn` route answers `null`. Both were live in production while
  // every session archive silently skipped itself.
  const tencent = CALENDAR_PROVIDERS.find((provider) => provider.name === "tencent");
  const sina = CALENDAR_PROVIDERS.find((provider) => provider.name === "sina");
  assert.ok(tencent, "the tencent calendar provider is missing");
  assert.ok(sina, "the sina calendar provider is missing");
  assert.ok(
    tencent.url.includes("appstock/app/kline/kline"),
    `the tencent calendar endpoint is not the verified one: ${tencent.url}`,
  );
  assert.ok(
    sina.url.includes("money.finance.sina.com.cn/quotes_service/api/json_v2.php"),
    `the sina calendar endpoint is not the verified one: ${sina.url}`,
  );
});

test("at least one calendar provider answers with a parseable trading calendar", async () => {
  const outcomes = await Promise.all(
    CALENDAR_PROVIDERS.map(async (provider) => {
      try {
        const response = await fetch(provider.url, {
          headers: provider.headers,
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) return { name: provider.name, state: `http_${response.status}`, days: [] as string[] };
        const payload: unknown = await response.json();
        return { name: provider.name, state: "ok", days: parseCalendarPayload(provider.name, payload) };
      } catch {
        return { name: provider.name, state: "network", days: [] as string[] };
      }
    }),
  );

  // No network at all in this environment: skip instead of failing the suite.
  if (outcomes.every((outcome) => outcome.state === "network")) return;

  const usable = outcomes.filter((outcome) => outcome.days.length > 0);
  assert.ok(
    usable.length > 0,
    `no calendar provider returned trading days: ${JSON.stringify(
      outcomes.map((outcome) => `${outcome.name}:${outcome.state}`),
    )}`,
  );
  for (const outcome of usable) {
    const last = outcome.days[outcome.days.length - 1];
    assert.match(last, /^\d{4}-\d{2}-\d{2}$/);
  }
});
