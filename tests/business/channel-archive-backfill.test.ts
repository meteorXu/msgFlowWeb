import assert from "node:assert/strict";
import test from "node:test";
import {
  clearRealtimeDigestSnapshot,
  resolveArchiveTradingDate,
} from "@/lib/channel-archive";

// 2026-12-10 is deliberately missing: it models a weekday the exchange
// calendar does not list as a trading day.
const CALENDAR = [
  "2026-12-07",
  "2026-12-08",
  "2026-12-09",
  "2026-12-11",
  "2026-12-14",
  "2026-12-15",
];

test("backfill target accepts a finished trading day from the calendar", () => {
  const decision = resolveArchiveTradingDate("2026-12-14", "2026-12-15", CALENDAR);
  assert.deepEqual(decision, { ok: true, tradingDate: "2026-12-14" });
});

test("backfill target rejects a malformed date label", () => {
  const decision = resolveArchiveTradingDate("2026-13-40", "2026-12-15", CALENDAR);
  assert.deepEqual(decision, { ok: false, reason: "not_a_date_label" });
});

test("backfill target rejects a future date", () => {
  const decision = resolveArchiveTradingDate("2026-12-16", "2026-12-15", CALENDAR);
  assert.deepEqual(decision, { ok: false, reason: "in_the_future" });
});

test("backfill target rejects the current date because the session is still open", () => {
  const decision = resolveArchiveTradingDate("2026-12-15", "2026-12-15", CALENDAR);
  assert.deepEqual(decision, { ok: false, reason: "not_yet_closed" });
});

test("backfill target rejects a weekend even when the calendar is unavailable", () => {
  const decision = resolveArchiveTradingDate("2026-12-13", "2026-12-15", []);
  assert.deepEqual(decision, { ok: false, reason: "not_a_trading_day" });
});

test("backfill target rejects a covered weekday the calendar does not list", () => {
  const decision = resolveArchiveTradingDate("2026-12-10", "2026-12-15", CALENDAR);
  assert.deepEqual(decision, { ok: false, reason: "not_a_trading_day" });
});

test("backfill target accepts a date older than the calendar coverage", () => {
  const decision = resolveArchiveTradingDate("2026-11-02", "2026-12-15", CALENDAR);
  assert.deepEqual(decision, { ok: true, tradingDate: "2026-11-02" });
});

test("archiving an older session keeps the realtime digest snapshot", async () => {
  const removed = await clearRealtimeDigestSnapshot("intraday", "2026-01-02");
  assert.equal(removed, 0);
});
