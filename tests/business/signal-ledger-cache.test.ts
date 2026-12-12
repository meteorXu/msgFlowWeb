import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSignalLedgerCacheKey,
  cropMovedMessagesForRole,
  stableChannelIds,
  resolveSignalLedgerCacheIdentity,
  type SignalLedgerCacheIdentity,
} from "@/lib/signal-ledger-cache";

function identity(overrides: Partial<SignalLedgerCacheIdentity> = {}): SignalLedgerCacheIdentity {
  return {
    channelIds: ["ch-b", "ch-a"],
    start: new Date("2026-11-17T01:00:00.000Z"),
    end: new Date("2026-11-17T07:00:00.000Z"),
    readyVersion: {
      ruleVersion: "rules-v1",
      activeChannelCount: 2,
      completedChannelCount: 2,
      current: true,
      ready: true,
    },
    contextVersions: [
      { channelId: "ch-b", signalContextVersion: 1 },
      { channelId: "ch-a", signalContextVersion: 1 },
    ],
    overrideStamp: "v0",
    ledgerDecidedAtMax: new Date("2026-11-17T06:59:00.000Z"),
    actions: ["buy", "sell"],
    perChannelLimit: 30,
    maxCandidates: 12000,
    isToday: true,
    ...overrides,
  };
}

test("same channel scope in a different order hashes to the same key", () => {
  const a = buildSignalLedgerCacheKey("intraday", identity({ channelIds: ["ch-a", "ch-b"] }));
  const b = buildSignalLedgerCacheKey("intraday", identity({ channelIds: ["ch-b", "ch-a"] }));
  assert.equal(a, b);
});

test("null scope (all) and empty scope (none) never share a cache entry", () => {
  const all = buildSignalLedgerCacheKey("intraday", identity({ channelIds: null }));
  const none = buildSignalLedgerCacheKey("intraday", identity({ channelIds: [] }));
  assert.notEqual(all, none);
  assert.equal(stableChannelIds(null), null);
  assert.deepEqual(stableChannelIds(["b", "a", "a"]), ["a", "b"]);
});

test("changing window, rule/context version, override stamp, watermark, or limit changes the key", () => {
  const base = buildSignalLedgerCacheKey("intraday", identity());
  assert.notEqual(
    base,
    buildSignalLedgerCacheKey("intraday", identity({ end: new Date("2026-11-17T07:01:00.000Z") })),
  );
  assert.notEqual(
    base,
    buildSignalLedgerCacheKey(
      "intraday",
      identity({
        readyVersion: {
          ruleVersion: "rules-v2",
          activeChannelCount: 2,
          completedChannelCount: 2,
          current: true,
          ready: true,
        },
      }),
    ),
  );
  assert.notEqual(
    base,
    buildSignalLedgerCacheKey(
      "intraday",
      identity({ contextVersions: [{ channelId: "ch-a", signalContextVersion: 1 }, { channelId: "ch-b", signalContextVersion: 2 }] }),
    ),
  );
  assert.notEqual(base, buildSignalLedgerCacheKey("intraday", identity({ overrideStamp: "v1-abc" })));
  assert.notEqual(
    base,
    buildSignalLedgerCacheKey("intraday", identity({ ledgerDecidedAtMax: new Date("2026-11-17T07:02:00.000Z") })),
  );
  assert.notEqual(base, buildSignalLedgerCacheKey("intraday", identity({ perChannelLimit: 31 })));
});

test("context version order does not change the key", () => {
  const a = buildSignalLedgerCacheKey(
    "plans",
    identity({
      contextVersions: [
        { channelId: "ch-a", signalContextVersion: 1 },
        { channelId: "ch-b", signalContextVersion: 2 },
      ],
    }),
  );
  const b = buildSignalLedgerCacheKey(
    "plans",
    identity({
      contextVersions: [
        { channelId: "ch-b", signalContextVersion: 2 },
        { channelId: "ch-a", signalContextVersion: 1 },
      ],
    }),
  );
  assert.equal(a, b);
});

test("non-admins see rule-generated moves but not human override moves", () => {
  const moved = [
    { id: "m1", override: undefined, kind: "plan" as const },
    { id: "m2", override: "plan" as const, kind: undefined },
  ];
  const visible = cropMovedMessagesForRole(moved, false);
  assert.deepEqual(visible?.map((m) => m.id), ["m1"]);
});

test("admins see every moved message; empty input yields undefined", () => {
  const moved = [
    { id: "m1", override: undefined, kind: "plan" as const },
    { id: "m2", override: "plan" as const, kind: undefined },
  ];
  assert.deepEqual(cropMovedMessagesForRole(moved, true)?.map((m) => m.id), ["m1", "m2"]);
  assert.equal(cropMovedMessagesForRole([], false), undefined);
  assert.equal(cropMovedMessagesForRole(undefined, false), undefined);
});

test("resolveSignalLedgerCacheIdentity requires a database; signature is exported", () => {
  assert.equal(typeof resolveSignalLedgerCacheIdentity, "function");
});