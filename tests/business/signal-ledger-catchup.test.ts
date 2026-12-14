import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import {
  enqueueSignalClassificationTasks,
  shouldEnqueuePaperRebuildForLedgerAction,
  utcWallClockTimestamp,
} from "@/lib/signal-ledger-catchup";

type QueryResolver = (query: Prisma.Sql) => unknown | Promise<unknown>;

function fakeDb(resolver: QueryResolver) {
  const calls: Prisma.Sql[] = [];
  const db = {
    $executeRaw: async (query: Prisma.Sql) => {
      calls.push(query);
      return resolver(query);
    },
  };
  return { db: db as never, calls };
}

test("batch enqueue deduplicates source identity and keeps an active processing lease", async () => {
  const now = new Date("2026-12-13T01:00:00.000Z");
  const earlier = new Date(now.getTime() - 60_000);
  const { db, calls } = fakeDb(() => 1);

  const result = await enqueueSignalClassificationTasks(db, [
    {
      sourceTable: "Message",
      sourceId: "msg-1",
      channelId: "ch-1",
      signalContextVersion: 2,
      reason: "ocr",
      availableAt: now,
    },
    {
      sourceTable: "Message",
      sourceId: "msg-1",
      channelId: "ch-1",
      signalContextVersion: 2,
      reason: "ocr-newer",
      availableAt: earlier,
    },
    {
      sourceTable: "Message",
      sourceId: "msg-1",
      channelId: "ch-2",
      signalContextVersion: 2,
      reason: "other-channel",
    },
  ], { now });

  assert.equal(result, 1);
  assert.equal(calls.length, 1);
  const sql = calls[0]?.sql ?? "";
  assert.match(sql, /VALUES/);
  assert.match(sql, /ON CONFLICT/);
  assert.match(sql, /"claimedAt" > \?/);
  assert.match(sql, /THEN "SignalClassificationTask"\."status"/);
  assert.match(sql, /ELSE 'pending'/);
  assert.match(sql, /"availableAt" = LEAST/);
  assert.match(sql, /"lastError" = NULL/);
  assert.match(sql, /FROM \(VALUES/);
  assert.match(sql, /FROM "Channel" AS channel/);
  assert.match(sql, /channel\."isActive" = TRUE/);
  assert.match(sql, /channel\."isListed" = TRUE/);
  assert.match(sql, /channel\.category IS NULL/);

  const values = calls[0]?.values ?? [];
  // The duplicate source/channel pair is collapsed, while the other channel is
  // retained. Prisma reuses equal parameters internally, so assert the data
  // contract rather than placeholder multiplicity.
  assert.ok(values.includes("msg-1"));
  assert.ok(values.includes("ch-1"));
  assert.ok(values.includes("ch-2"));
  assert.ok(values.includes(utcWallClockTimestamp(earlier)));
  assert.ok(values.includes(utcWallClockTimestamp(now)));
  assert.ok(!values.includes("ocr"));
  assert.ok(values.includes("ocr-newer"));
});


test("UTC wall-clock formatting does not depend on the host timezone", () => {
  assert.equal(
    utcWallClockTimestamp(new Date("2026-12-13T01:00:00.123Z")),
    "2026-12-13T01:00:00.123",
  );
});

test("batch enqueue chunks requests at the hard upper bound", async () => {
  const { db, calls } = fakeDb(() => 1);
  const input = Array.from({ length: 501 }, (_, index) => ({
    sourceTable: "Message" as const,
    sourceId: `msg-${index}`,
    channelId: "ch-1",
    signalContextVersion: 1,
    reason: "bulk",
  }));

  assert.equal(await enqueueSignalClassificationTasks(db, input, { batchSize: 10_000 }), 2);
  assert.equal(calls.length, 2);
  assert.equal((calls[0]?.sql.match(/\?/g) ?? []).length > 0, true);
  assert.ok(calls[1]?.values.includes("msg-500"));
});

test("batch enqueue does nothing for an empty input", async () => {
  const { db, calls } = fakeDb(() => {
    throw new Error("must not query");
  });
  assert.equal(await enqueueSignalClassificationTasks(db, []), 0);
  assert.equal(calls.length, 0);
});

test("batch enqueue cannot insert sources from channels outside the KOL scope", async () => {
  const { db, calls } = fakeDb(() => 1);

  await enqueueSignalClassificationTasks(db, [{
    sourceTable: "Message",
    sourceId: "news-msg",
    channelId: "news-channel",
    signalContextVersion: 1,
    reason: "ocr_orphan_cleanup",
  }]);

  const sql = calls[0]?.sql ?? "";
  assert.match(sql, /WHERE EXISTS/);
  assert.match(sql, /channel\.id = input\."channelId"/);
  assert.match(sql, /channel\."isActive" = TRUE/);
  assert.match(sql, /channel\."isListed" = TRUE/);
  assert.match(sql, /channel\.category IS NULL/);
});

test("paper rebuild is enqueued only when a buy/sell verdict appears or disappears", () => {
  // A real signal appears from an unresolved row.
  assert.equal(shouldEnqueuePaperRebuildForLedgerAction(null, "buy"), true);
  assert.equal(shouldEnqueuePaperRebuildForLedgerAction("unresolved", "sell"), true);
  // A stale signal disappears or is vetoed.
  assert.equal(shouldEnqueuePaperRebuildForLedgerAction("buy", null), true);
  assert.equal(shouldEnqueuePaperRebuildForLedgerAction("sell", "noise"), true);
  // The direction changes, so the old order and the new one cannot coexist.
  assert.equal(shouldEnqueuePaperRebuildForLedgerAction("buy", "sell"), true);
  // Reclassifying non-tradable rows cannot change any order, lot, NAV or score.
  assert.equal(shouldEnqueuePaperRebuildForLedgerAction(null, null), false);
  assert.equal(shouldEnqueuePaperRebuildForLedgerAction("unresolved", "unresolved"), false);
  assert.equal(shouldEnqueuePaperRebuildForLedgerAction("plan", "noise"), false);
  assert.equal(shouldEnqueuePaperRebuildForLedgerAction("review", "unresolved"), false);
});
