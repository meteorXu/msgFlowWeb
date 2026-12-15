import assert from "node:assert/strict";
import test from "node:test";
import { dailyCloseFromSeries, simulateChannelLegs } from "@/lib/paper-desk";
import type { PaperTradeLeg } from "@/lib/paper-trading";

function leg(sourceId: string, code: string, at: string): PaperTradeLeg {
  return {
    sourceTable: "Message",
    sourceId,
    messageId: sourceId,
    originalMessageId: null,
    channelId: "ch-prefetch",
    signalContextVersion: 1,
    signalAt: new Date(at),
    anchorSource: "ingested_at",
    action: "buy",
    code,
    name: "Test Stock",
    parserVersion: "2026-12-09.v15",
    anchorMissing: false,
  };
}

function slowProvider() {
  const state = { calls: 0, inFlight: 0, maxInFlight: 0 };
  const wait = async () => {
    state.calls += 1;
    state.inFlight += 1;
    state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    state.inFlight -= 1;
  };
  return {
    state,
    provider: {
      bars: async () => { await wait(); return []; },
      prevClose: async () => { await wait(); return 10; },
      dailyClose: async () => { await wait(); return 10; },
      latestPrice: async () => { await wait(); return 10; },
    },
  };
}

test("the replay warms the quote cache instead of fetching one leg at a time", async () => {
  const { state, provider } = slowProvider();
  const legs = [
    leg("s-1", "600519", "2026-12-02T01:35:00.000Z"),
    leg("s-2", "600520", "2026-12-02T01:36:00.000Z"),
    leg("s-3", "600521", "2026-12-02T01:37:00.000Z"),
  ];

  const simulation = await simulateChannelLegs(
    "ch-prefetch",
    legs,
    provider,
    {
      asOf: new Date("2026-12-02T02:00:00.000Z"),
      windowStart: new Date("2026-09-03T02:00:00.000Z"),
    },
  );

  assert.equal(simulation.orders.length, 3);
  assert.ok(
    state.maxInFlight > 1,
    `the quotes were still fetched one after another (max in flight ${state.maxInFlight})`,
  );
});

test("an anchorless leg does not trigger a quote request", async () => {
  const { state, provider } = slowProvider();
  const anchorless = { ...leg("s-9", "600522", "2026-12-02T01:38:00.000Z"), anchorMissing: true };

  const simulation = await simulateChannelLegs(
    "ch-prefetch",
    [anchorless],
    provider,
    {
      asOf: new Date("2026-12-02T02:00:00.000Z"),
      windowStart: new Date("2026-09-03T02:00:00.000Z"),
    },
  );

  assert.equal(simulation.orders[0]?.status, "rejected_no_anchor");
  assert.equal(state.calls, 0);
});

test("a close is read from the daily series with the same twenty day window", () => {
  const rows = [
    { time: "2026-11-20", close: 10 },
    { time: "2026-12-02", close: 20 },
    { time: "2026-12-05", close: 30 },
  ];

  // The last close at or before the day, exactly like the per-day close.
  assert.equal(dailyCloseFromSeries(rows, "2026-12-03"), 20);
  assert.equal(dailyCloseFromSeries(rows, "2026-12-05"), 30);
  assert.equal(dailyCloseFromSeries(rows, "2026-11-25"), 10);
  // Older than the twenty day window: no close, so the day stays unpriced.
  assert.equal(dailyCloseFromSeries(rows, "2026-11-01"), null);
  // A suspended stock keeps its last close inside the window.
  assert.equal(dailyCloseFromSeries(rows, "2026-12-01"), 10);
});
