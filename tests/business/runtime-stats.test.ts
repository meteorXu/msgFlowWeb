import assert from "node:assert/strict";
import test from "node:test";
import {
  RUNTIME_STATS_PERSIST_INTERVAL_MS,
  normalizeRuntimeStatSnapshot,
  shouldPersistRuntimeStat,
} from "@/lib/runtime-stats";

test("normalizeRuntimeStatSnapshot keeps a valid lane and rounds metrics", () => {
  const snapshot = normalizeRuntimeStatSnapshot({
    lane: " FAST ",
    wallMs: "3412.6",
    tasks: "27.4",
  });
  assert.ok(snapshot);
  assert.equal(snapshot.lane, "fast");
  assert.equal(snapshot.wallMs, 3413);
  assert.equal(snapshot.tasks, 27);
  assert.ok(!Number.isNaN(Date.parse(snapshot.at)));
});

test("normalizeRuntimeStatSnapshot rejects unknown lanes and invalid wall time", () => {
  assert.equal(normalizeRuntimeStatSnapshot({ lane: "urgent", wallMs: 10 }), null);
  assert.equal(normalizeRuntimeStatSnapshot({ lane: "fast", wallMs: -1 }), null);
  assert.equal(normalizeRuntimeStatSnapshot({ lane: "fast", wallMs: "abc" }), null);
  assert.equal(normalizeRuntimeStatSnapshot(null), null);
});

test("normalizeRuntimeStatSnapshot keeps a missing task count as null", () => {
  const snapshot = normalizeRuntimeStatSnapshot({ lane: "normal", wallMs: 900 });
  assert.ok(snapshot);
  assert.equal(snapshot.tasks, null);
});

test("shouldPersistRuntimeStat throttles reports inside the persistence window", () => {
  const now = Date.parse("2026-12-13T03:00:00.000Z");
  const justPersisted = new Date(now - 15_000).toISOString();
  const stale = new Date(now - RUNTIME_STATS_PERSIST_INTERVAL_MS).toISOString();

  assert.equal(shouldPersistRuntimeStat(null, now), true);
  assert.equal(shouldPersistRuntimeStat("not-a-date", now), true);
  assert.equal(shouldPersistRuntimeStat(justPersisted, now), false);
  assert.equal(shouldPersistRuntimeStat(stale, now), true);
});