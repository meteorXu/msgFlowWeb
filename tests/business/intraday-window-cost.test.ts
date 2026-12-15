import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { loadIntradaySignalsInWindow } from "@/lib/intraday-signals";
import type { ReadySignalLedgerVersion } from "@/lib/signal-ledger-read";

const READY: ReadySignalLedgerVersion = {
  ruleVersion: "current-rules",
  current: true,
  ready: true,
  completedChannelCount: 1,
  activeChannelCount: 1,
};

test("an intraday window reports the cost of every stage it spent", async () => {
  const lines: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => {
    lines.push(args.map((value) => String(value)).join(" "));
  };
  const db = {
    $queryRaw: async () => [],
    signalOverride: { findMany: async () => [] },
  } as unknown as PrismaClient;
  try {
    const result = await loadIntradaySignalsInWindow(
      new Date("2026-12-15T01:00:00.000Z"),
      new Date("2026-12-15T02:00:00.000Z"),
      "2026-12-15",
      ["chan_1"],
      10,
      100,
      READY,
      false,
      db,
    );
    assert.equal(result.totalSignals, 0);
  } finally {
    console.log = original;
  }
  const line = lines.find((entry) => entry.includes("intraday_window"));
  assert.ok(line, "the window assembly did not report its cost");
  const payload = JSON.parse(line);
  assert.equal(payload.scope, "intraday");
  assert.equal(payload.message, "intraday_window");
  assert.equal(typeof payload.totalMs, "number");
  assert.equal(typeof payload.ledgerMs, "number");
  assert.equal(typeof payload.overrideMs, "number");
  assert.equal(payload.date, "2026-12-15");
});
