import assert from "node:assert/strict";
import test from "node:test";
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
} from "@/lib/paper-performance";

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
