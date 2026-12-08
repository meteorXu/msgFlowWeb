import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import {
  paperNumber,
  paperNumberOrZero,
  paperNumberRequired,
} from "@/lib/paper-number";
import {
  PAPER_PERFORMANCE_DEFAULT_LIMIT,
  PAPER_PERFORMANCE_MAX_LIMIT,
  decodePaperPerformanceCursor,
  encodePaperPerformanceCursor,
  normalizePaperPerformanceParams,
  paperPerformanceCutoff,
  paperPnlFromParts,
  paperPositionReturnRate,
  paperPositionUnrealizedPnl,
  paperTradeReturnRate,
  scoreWindowForDays,
  summarizePaperPositionEntries,
  summarizeUnfilledSellIntents,
} from "@/lib/paper-performance";

test("paper numeric boundaries convert Prisma decimals without leaking strings", () => {
  assert.equal(paperNumber(new Prisma.Decimal("123.45")), 123.45);
  assert.equal(paperNumber("123.45"), 123.45);
  assert.equal(paperNumber(123.45), 123.45);
  assert.equal(paperNumber(null), null);
  assert.equal(paperNumber("not-a-number"), null);
  assert.equal(paperNumber(Number.NaN), null);
  assert.equal(paperNumberOrZero("not-a-number"), 0);
  assert.equal(paperNumberRequired(new Prisma.Decimal("9.99"), "test"), 9.99);
  assert.throws(() => paperNumberRequired("bad", "test"), /test is not a finite number/);
});

test("paper performance parameters only expose the two score windows", () => {
  assert.deepEqual(normalizePaperPerformanceParams(new URLSearchParams("days=90&limit=75")), {
    days: 90,
    limit: 75,
    cursor: null,
  });
  assert.deepEqual(normalizePaperPerformanceParams(new URLSearchParams("days=31&limit=999")), {
    days: 30,
    limit: PAPER_PERFORMANCE_MAX_LIMIT,
    cursor: null,
  });
  assert.deepEqual(normalizePaperPerformanceParams(new URLSearchParams("days=bad&limit=0")), {
    days: 30,
    limit: 1,
    cursor: null,
  });
  assert.deepEqual(normalizePaperPerformanceParams(new URLSearchParams()), {
    days: 30,
    limit: PAPER_PERFORMANCE_DEFAULT_LIMIT,
    cursor: null,
  });
});

test("paper trade P&L subtracts both fee legs from gross profit", () => {
  assert.deepEqual(paperPnlFromParts(10, 12, 1000, 5, 65), {
    grossPnl: 2000,
    pnl: 1930,
  });
  assert.equal(paperPnlFromParts(10, 12, 0, 0, 0), null);
});

test("paper return rates use the actual cash committed to the position", () => {
  assert.equal(paperTradeReturnRate(10, 1000, 5, 1930), 1930 / 10005);
  assert.equal(paperTradeReturnRate(0, 1000, 0, 100), null);
  assert.equal(paperPositionReturnRate(10, 12), 0.2);
  assert.equal(paperPositionReturnRate(10, null), null);
  assert.equal(paperPositionUnrealizedPnl(1000, 10, 12), 2000);
  assert.equal(paperPositionUnrealizedPnl(1000, 10, null), null);
});

test("paper performance cursor round-trips and rejects malformed values", () => {
  const cursor = { exitAt: new Date("2026-11-27T06:30:00.000Z"), id: "trade_1" };
  const encoded = encodePaperPerformanceCursor(cursor);
  assert.deepEqual(decodePaperPerformanceCursor(encoded), cursor);
  assert.equal(decodePaperPerformanceCursor("not base64!"), null);
  assert.equal(decodePaperPerformanceCursor(Buffer.from("{}").toString("base64url")), null);
});

test("paper performance cutoff and score windows follow the selected range", () => {
  const asOf = new Date("2026-11-28T00:00:00.000Z");
  assert.equal(paperPerformanceCutoff(asOf, 30).toISOString(), "2026-10-29T00:00:00.000Z");
  const windows = [
    { windowDays: 30, trades: 0 } as const,
    { windowDays: 90, trades: 0 } as const,
  ];
  assert.equal(scoreWindowForDays(windows, 30)?.windowDays, 30);
  assert.equal(scoreWindowForDays(windows, 60), null);
});

test("paper position entry timing is derived from the remaining FIFO lots", () => {
  assert.deepEqual(summarizePaperPositionEntries([]), new Map());

  const single = new Date("2026-11-25T02:30:00.000Z");
  const first = new Date("2026-11-26T01:45:00.000Z");
  const latest = new Date("2026-11-27T05:10:00.000Z");
  const timings = summarizePaperPositionEntries([
    { code: "600519", entryAt: single },
    { code: "300750", entryAt: latest },
    { code: "300750", entryAt: first },
  ]);

  assert.deepEqual(timings.get("600519"), {
    openedAt: single,
    lastEntryAt: single,
    entryBatches: 1,
  });
  assert.deepEqual(timings.get("300750"), {
    openedAt: first,
    lastEntryAt: latest,
    entryBatches: 2,
  });
});

test("unfilled sell intents explain open positions without including orphan sells", () => {
  const older = new Date("2026-12-03T01:47:00.000Z");
  const latest = new Date("2026-12-03T02:05:00.000Z");
  const intents = summarizeUnfilledSellIntents(
    [
      {
        id: "sell-open-old",
        code: "603324",
        name: "盛剑科技",
        side: "sell",
        status: "rejected_limit_down",
        rejectReason: "limit_down_locked",
        createdAt: older,
        anchorAt: older,
      },
      {
        id: "sell-open-latest",
        code: "603324",
        name: "盛剑科技",
        side: "sell",
        status: "rejected_t_plus_one",
        rejectReason: "no_settled_shares",
        createdAt: latest,
        anchorAt: latest,
      },
      {
        id: "sell-orphan",
        code: "002579",
        name: "中京电子",
        side: "sell",
        status: "rejected_no_position",
        rejectReason: "no_position",
        createdAt: latest,
        anchorAt: latest,
      },
      {
        id: "sell-filled",
        code: "600519",
        name: "贵州茅台",
        side: "sell",
        status: "filled",
        rejectReason: null,
        createdAt: latest,
        anchorAt: latest,
      },
    ],
    new Map([
      ["603324", new Date("2026-12-03T01:30:00.000Z")],
      ["600519", null],
      ["000001", null],
    ]),
  );

  assert.deepEqual(intents, [
    {
      id: "sell-open-latest",
      code: "603324",
      name: "盛剑科技",
      status: "rejected_t_plus_one",
      rejectReason: "no_settled_shares",
      createdAt: "2026-12-03T02:05:00.000Z",
      anchorAt: "2026-12-03T02:05:00.000Z",
    },
  ]);
});

test("unfilled sell intents ignore orders created before the current position opened", () => {
  const beforeReopen = new Date("2026-12-03T01:40:00.000Z");
  const openedAt = new Date("2026-12-04T01:30:00.000Z");
  const intents = summarizeUnfilledSellIntents(
    [
      {
        id: "sell-before-reopen",
        code: "601398",
        name: "ICBC",
        side: "sell",
        status: "rejected_limit_down",
        rejectReason: "limit_down_locked",
        createdAt: beforeReopen,
        anchorAt: beforeReopen,
      },
    ],
    new Map([["601398", openedAt]]),
  );

  assert.deepEqual(intents, []);
});
