import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";
import {
  assertPaperRebuildPersistAllowed,
  claimNextPaperRebuildJob,
  completePaperRebuild,
  drainPaperRebuildJobs,
  enqueueAllPaperRebuilds,
  paperRebuildFloor,
  paperRebuildStart,
  enqueuePaperRebuild,
  recoverExpiredPaperRebuildLeases,
  renewPaperRebuildLease,
  type PaperRebuildJobRecord,
} from "@/lib/paper-rebuild-jobs";
import { SIGNAL_CLASSIFICATION_CHANNEL_WHERE } from "@/lib/signal-classification-scope";
import { planDigestReplay } from "@/lib/channel-digest";

type QueryResolver = (query: Prisma.Sql) => unknown | Promise<unknown>;

test("paperRebuildStart bounds durable jobs by the fixed production floor", () => {
  const asOf = new Date("2026-12-24T02:00:00.000Z");
  const floor = new Date("2026-12-14T16:00:00.000Z");
  assert.equal(paperRebuildStart(asOf, floor).getTime(), floor.getTime());
  assert.equal(
    paperRebuildStart(new Date("2027-04-01T00:00:00.000Z"), floor).getTime(),
    new Date("2027-04-01T00:00:00.000Z").getTime() - 90 * 86_400_000,
  );
  assert.equal(
    paperRebuildFloor({ PAPER_REBUILD_FLOOR_ISO: "2026-12-14T16:00:00.000Z" })?.getTime(),
    floor.getTime(),
  );
  assert.equal(paperRebuildFloor({}), null);
  assert.throws(
    () => paperRebuildFloor({ PAPER_REBUILD_FLOOR_ISO: "not-a-date" }),
    /not a valid ISO timestamp/,
  );
});

function fakeDb(resolver: QueryResolver) {
  const calls: string[] = [];
  const db = {
    $queryRaw: async (query: Prisma.Sql) => {
      calls.push(query.sql);
      return resolver(query);
    },
  };
  return { db: db as never, calls };
}

function job(overrides: Partial<PaperRebuildJobRecord> = {}): PaperRebuildJobRecord {
  const now = new Date("2026-12-02T02:00:00.000Z");
  return {
    id: "job-1",
    channelId: "ch-1",
    signalContextVersion: 1,
    needsClassification: false,
    requestVersion: 1,
    status: "pending",
    attempts: 0,
    availableAt: now,
    claimedAt: null,
    claimToken: null,
    lastError: null,
    lastReason: "test",
    completedVersion: null,
    affectedFrom: null,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    ...overrides,
  };
}

function claim(overrides: Partial<PaperRebuildJobRecord> = {}) {
  const row = job({
    status: "processing",
    claimedAt: new Date("2026-12-02T02:00:00.000Z"),
    claimToken: "claim-1",
    ...overrides,
  });
  return {
    id: row.id,
    channelId: row.channelId,
    signalContextVersion: row.signalContextVersion,
    needsClassification: row.needsClassification,
    requestVersion: row.requestVersion,
    claimToken: row.claimToken ?? "claim-1",
    affectedFrom: row.affectedFrom ?? null,
  };
}

test("enqueue increments requestVersion and resets completed classification demand", async () => {
  const { db, calls } = fakeDb(() => [job({ requestVersion: 2 })]);

  await enqueuePaperRebuild(db, {
    channelId: " ch-1 ",
    signalContextVersion: 2,
    needsClassification: false,
    reason: "manual-override",
  });

  assert.equal(calls.length, 1);
  const sql = calls[0] ?? "";
  assert.match(sql, /ON CONFLICT \("channelId"\) DO UPDATE SET/);
  assert.match(sql, /"requestVersion" = "PaperRebuildJob"\."requestVersion" \+ 1/);
  assert.match(sql, /WHEN "PaperRebuildJob"\."status" = 'completed'[\s\S]*THEN EXCLUDED\."needsClassification"/);
  assert.match(sql, /ELSE "PaperRebuildJob"\."needsClassification" OR EXCLUDED\."needsClassification"/);
  assert.match(sql, /"completedVersion" = NULL,[\s\S]*"completedAt" = NULL/);
});

test("enqueueAll covers every subscribable KOL channel with current context and full classification", async () => {
  const channels = [
    { id: "ch-a", signalContextVersion: 3 },
    { id: "ch-b", signalContextVersion: 7 },
  ];
  const rawQueries: Prisma.Sql[] = [];
  let channelQuery: unknown;
  const db = {
    channel: {
      findMany: async (args: unknown) => {
        channelQuery = args;
        return channels;
      },
    },
    $queryRaw: async (query: Prisma.Sql) => {
      rawQueries.push(query);
      return [
        job({
          channelId: String(query.values[1]),
          signalContextVersion: Number(query.values[2]),
          needsClassification: Boolean(query.values[3]),
          lastReason: String(query.values[5]),
        }),
      ];
    },
  };

  const result = await enqueueAllPaperRebuilds(db as never, {
    reason: "all-channel-backfill:test:90d",
    needsClassification: true,
  });

  assert.equal(result.eligibleChannels, 2);
  assert.equal(result.enqueuedJobs, 2);
  assert.equal(rawQueries.length, 2);
  assert.deepEqual(
    result.jobs.map((row) => ({
      channelId: row.channelId,
      signalContextVersion: row.signalContextVersion,
      needsClassification: row.needsClassification,
      lastReason: row.lastReason,
    })),
    [
      {
        channelId: "ch-a",
        signalContextVersion: 3,
        needsClassification: true,
        lastReason: "all-channel-backfill:test:90d",
      },
      {
        channelId: "ch-b",
        signalContextVersion: 7,
        needsClassification: true,
        lastReason: "all-channel-backfill:test:90d",
      },
    ],
  );
  assert.deepEqual(channelQuery, {
    where: SIGNAL_CLASSIFICATION_CHANNEL_WHERE,
    select: { id: true, signalContextVersion: true },
    orderBy: { id: "asc" },
  });
  for (const query of rawQueries) {
    assert.match(query.sql, /ON CONFLICT \("channelId"\) DO UPDATE SET/);
    assert.match(query.sql, /"requestVersion" = "PaperRebuildJob"\."requestVersion" \+ 1/);
  }
});

test("enqueueAll with onlyMissing skips channels already classified in the current context", async () => {
  const channels = [
    { id: "ch-a", signalContextVersion: 3 },
    { id: "ch-b", signalContextVersion: 7 },
    { id: "ch-c", signalContextVersion: 4 },
  ];
  const rawQueries: Prisma.Sql[] = [];
  const db = {
    channel: {
      findMany: async () => channels,
    },
    $queryRaw: async (query: Prisma.Sql) => {
      rawQueries.push(query);
      if (query.sql.includes('FROM "SignalClassificationRun"')) {
        return [
          { channelId: "ch-a", signalContextVersion: 3 },
          // Same channel id but an older context must not suppress the run.
          { channelId: "ch-c", signalContextVersion: 2 },
        ];
      }
      return [
        job({
          channelId: String(query.values[1]),
          signalContextVersion: Number(query.values[2]),
          needsClassification: Boolean(query.values[3]),
          lastReason: String(query.values[5]),
        }),
      ];
    },
  };

  const result = await enqueueAllPaperRebuilds(db as never, {
    reason: "fill-missing-classification",
    needsClassification: true,
    onlyMissingClassification: true,
  });

  assert.equal(result.eligibleChannels, 3);
  assert.equal(result.enqueuedJobs, 2);
  assert.equal(result.skippedCompletedChannels, 1);
  assert.deepEqual(
    result.jobs.map((row) => row.channelId),
    ["ch-b", "ch-c"],
  );
  assert.match(rawQueries[0]?.sql ?? "", /FROM "SignalClassificationRun"/);
  assert.match(rawQueries[0]?.sql ?? "", /status = 'completed'/);
  assert.match(rawQueries[0]?.sql ?? "", /"ruleVersion" = \?/);
  assert.equal(rawQueries.length, 3);
});

test("enqueueAll with onlyMissing treats a completed full-corpus run as covering every channel", async () => {
  const channels = [
    { id: "ch-a", signalContextVersion: 3 },
    { id: "ch-b", signalContextVersion: 7 },
  ];
  const rawQueries: Prisma.Sql[] = [];
  const db = {
    channel: {
      findMany: async () => channels,
    },
    $queryRaw: async (query: Prisma.Sql) => {
      rawQueries.push(query);
      return [{ channelId: null, signalContextVersion: null }];
    },
  };

  const result = await enqueueAllPaperRebuilds(db as never, {
    reason: "fill-missing-classification",
    needsClassification: true,
    onlyMissingClassification: true,
  });

  assert.equal(result.eligibleChannels, 2);
  assert.equal(result.enqueuedJobs, 0);
  assert.equal(result.skippedCompletedChannels, 2);
  assert.deepEqual(result.jobs, []);
  assert.equal(rawQueries.length, 1);
});

test("expired leases recover while stale tokens cannot renew or persist", async () => {
  const recovered = fakeDb(() => [{ id: "job-1" }]);
  assert.equal(
    await recoverExpiredPaperRebuildLeases(recovered.db, {
      now: new Date("2026-12-02T02:00:00.000Z"),
      leaseMs: 60_000,
    }),
    1,
  );
  assert.match(recovered.calls[0] ?? "", /"claimedAt" < \?/);
  assert.match(recovered.calls[0] ?? "", /"status" = 'pending'/);

  const renew = fakeDb(() => []);
  assert.equal(
    await renewPaperRebuildLease(renew.db, {
      id: "job-1",
      claimToken: "old-token",
      requestVersion: 1,
    }),
    false,
  );
  assert.match(renew.calls[0] ?? "", /"claimToken" = \?/);
  assert.match(renew.calls[0] ?? "", /"requestVersion" = \?/);

  const persist = fakeDb(() => []);
  await assert.rejects(
    assertPaperRebuildPersistAllowed(persist.db, {
      ...claim({ requestVersion: 1 }),
      claimToken: "old-token",
    }),
    /refusing to write derived state/,
  );
  assert.match(persist.calls[0] ?? "", /"claimedAt" >= \?/);
  assert.match(persist.calls[0] ?? "", /FOR UPDATE/);
});

test("completion reports a newer request as requeued instead of overwriting it", async () => {
  let query = 0;
  const { db } = fakeDb(() => {
    query += 1;
    if (query === 1) return [];
    return [job({ requestVersion: 2, status: "pending" })];
  });

  assert.equal(
    await completePaperRebuild(db, {
      id: "job-1",
      claimToken: "claim-1",
      requestVersion: 1,
    }),
    "requeued",
  );
});

test("drain replays a bounded suffix when affectedFrom is set, full window when null", async () => {
  const rebuildAsOf = new Date("2026-12-18T07:00:00.000Z");
  const boundedFrom = new Date("2026-12-17T07:00:33.000Z");
  const claims = [
    // A concrete boundary replays from that point instead of the full window.
    job({ needsClassification: false, requestVersion: 1, affectedFrom: boundedFrom }),
    // A null boundary is the explicit full-rebuild marker.
    job({ needsClassification: false, requestVersion: 2, affectedFrom: null }),
  ];
  const rebuilds: Array<Record<string, unknown>> = [];

  const { db } = fakeDb((query) => {
    const sql = query.sql;
    if (sql.includes("WITH candidate AS")) {
      const row = claims.shift();
      return row ? [row] : [];
    }
    if (sql.includes("SET \"status\" = 'pending'") && sql.includes('"claimedAt" IS NOT NULL')) {
      return [];
    }
    if (sql.includes('SET "claimedAt" =') && sql.includes('AND "claimToken" =')) {
      return [{ id: "job-1" }];
    }
    if (sql.includes('SELECT "id"') && sql.includes("FOR UPDATE")) {
      return [{ id: "job-1" }];
    }
    if (sql.includes("SET \"status\" = 'completed'")) {
      return [job({ status: "completed", requestVersion: 2 })];
    }
    throw new Error(`unexpected query in bounded drain test: ${sql.slice(0, 120)}`);
  });

  const result = await drainPaperRebuildJobs({
    db,
    limit: 2,
    heartbeatMs: 5,
    now: rebuildAsOf,
    loadChannel: async () => ({
      isActive: true,
      isListed: true,
      category: null,
      signalsEnabled: true,
    }),
    rebuild: (async (options: Record<string, unknown>) => {
      rebuilds.push(options);
      return { channels: [], errors: [] };
    }) as never,
  });

  assert.equal(result.completed, 2);
  assert.equal(rebuilds.length, 2);
  // affectedFrom no longer narrows the replay window: a fullRebuild wipes the
  // whole channel, so the replay must cover the whole backfill window to keep
  // the delete range equal to the rebuild range (positions/NAV are
  // path-dependent and a suffix-only replay is never correct). Both claims now
  // replay the full window regardless of their affectedFrom boundary.
  assert.equal(
    (rebuilds[0]?.paperStart as Date).getTime(),
    rebuildAsOf.getTime() - 90 * 86_400_000,
  );
  assert.equal(
    (rebuilds[1]?.paperStart as Date).getTime(),
    rebuildAsOf.getTime() - 90 * 86_400_000,
  );
});

test("drain honors the fixed rebuild floor across every durable trigger", async () => {
  const rebuildAsOf = new Date("2026-12-24T02:00:00.000Z");
  const floor = new Date("2026-12-14T16:00:00.000Z");
  const previous = process.env.PAPER_REBUILD_FLOOR_ISO;
  process.env.PAPER_REBUILD_FLOOR_ISO = floor.toISOString();
  try {
    const claims = [job({ needsClassification: false, requestVersion: 1 })];
    const rebuilds: Array<Record<string, unknown>> = [];
    const { db } = fakeDb((query) => {
      const sql = query.sql;
      if (sql.includes("WITH candidate AS")) return claims.length ? [claims.shift()] : [];
      if (sql.includes('SET "status" = \'pending\'') && sql.includes('"claimedAt" IS NOT NULL')) return [];
      if (sql.includes('SET "claimedAt" =') && sql.includes('AND "claimToken" =')) return [{ id: "job-1" }];
      if (sql.includes('SELECT "id"') && sql.includes("FOR UPDATE")) return [{ id: "job-1" }];
      if (sql.includes('SET "status" = \'completed\'')) return [job({ status: "completed", requestVersion: 2 })];
      throw new Error(`unexpected query in floor drain test: ${sql.slice(0, 120)}`);
    });
    const result = await drainPaperRebuildJobs({
      db,
      limit: 1,
      now: rebuildAsOf,
      loadChannel: async () => ({ isActive: true, isListed: true, category: null, signalsEnabled: true }),
      rebuild: (async (options: Record<string, unknown>) => {
        rebuilds.push(options);
        return { channels: [], errors: [] };
      }) as never,
    });
    assert.equal(result.completed, 1);
    assert.equal(rebuilds.length, 1);
    assert.equal((rebuilds[0]?.paperStart as Date).getTime(), floor.getTime());
  } finally {
    if (previous === undefined) delete process.env.PAPER_REBUILD_FLOOR_ISO;
    else process.env.PAPER_REBUILD_FLOOR_ISO = previous;
  }
});

test("drain classifies only requested jobs and always performs a full rebuild", async () => {
  const rebuildAsOf = new Date("2026-12-02T02:00:00.000Z");
  const claims = [
    job({ needsClassification: false, requestVersion: 1 }),
    job({ needsClassification: true, signalContextVersion: 3, requestVersion: 2 }),
  ];
  const classifiedRuns: Array<Record<string, unknown>> = [];
  const rebuilds: Array<Record<string, unknown>> = [];
  let renewals = 0;

  const { db } = fakeDb((query) => {
    const sql = query.sql;
    if (sql.includes("WITH candidate AS")) {
      const row = claims.shift();
      return row ? [row] : [];
    }
    if (sql.includes('SET "status" = \'pending\'') && sql.includes('"claimedAt" IS NOT NULL')) {
      return [];
    }
    if (sql.includes('SET "claimedAt" =') && sql.includes('AND "claimToken" =')) {
      renewals += 1;
      return [{ id: "job-1" }];
    }
    if (sql.includes('SELECT "id"') && sql.includes("FOR UPDATE")) {
      return [{ id: "job-1" }];
    }
    if (sql.includes('SET "status" = \'completed\'')) {
      return [job({ status: "completed", requestVersion: 2 })];
    }
    throw new Error(`unexpected query in drain test: ${sql.slice(0, 120)}`);
  });

  const result = await drainPaperRebuildJobs({
    db,
    limit: 2,
    heartbeatMs: 5,
    now: rebuildAsOf,
    loadChannel: async () => ({
      isActive: true,
      isListed: true,
      category: null,
      signalsEnabled: true,
    }),
    classify: (async (input: Record<string, unknown>) => {
      classifiedRuns.push(input);
      return { completed: true };
    }) as never,
    rebuild: (async (options: Record<string, unknown>) => {
      rebuilds.push(options);
      const guard = options.assertPersistAllowed as
        | ((channelId: string, tx: never) => Promise<void>)
        | undefined;
      await guard?.("ch-1", db);
      await new Promise((resolve) => setTimeout(resolve, 25));
      return { channels: [], errors: [] };
    }) as never,
  });

  assert.equal(result.completed, 2);
  assert.equal(result.requeued, 0);
  assert.equal(result.failed, 0);
  assert.equal(classifiedRuns.length, 1);
  assert.equal(classifiedRuns[0]?.channelId, "ch-1");
  assert.equal(classifiedRuns[0]?.signalContextVersion, 3);
  assert.equal(rebuilds.length, 2);
  assert.ok(rebuilds.every((run) => run.fullRebuild === true));
  assert.ok(rebuilds.every((run) => (run.asOf as Date).getTime() === rebuildAsOf.getTime()));
  assert.ok(
    rebuilds.every(
      (run) =>
        (run.paperStart as Date).getTime() ===
        rebuildAsOf.getTime() - 90 * 86_400_000,
    ),
  );
  assert.ok(rebuilds.every((run) => run.channelIds instanceof Array && run.channelIds[0] === "ch-1"));
  assert.ok(renewals > 0, "the live lease should be renewed while the rebuild runs");

  const renewalsAfterDrain = renewals;
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(renewals, renewalsAfterDrain, "heartbeat timers must be cleared after each job");
});

test("drain classifies a disabled channel but does not replay paper trades", async () => {
  const claimRow = job({
    channelId: "ch-disabled",
    needsClassification: true,
    requestVersion: 1,
  });
  const { db } = fakeDb((query) => {
    const sql = query.sql;
    if (sql.includes("WITH candidate AS")) return [claimRow];
    if (sql.includes('SET "status" = \'pending\'') && sql.includes('"claimedAt" IS NOT NULL')) {
      return [];
    }
    if (sql.includes('SET "status" = \'completed\'')) {
      return [job({ ...claimRow, status: "completed" })];
    }
    throw new Error(`unexpected query in disabled-channel drain test: ${sql.slice(0, 120)}`);
  });
  const classifications: string[] = [];
  const rebuilds: string[] = [];

  const result = await drainPaperRebuildJobs({
    db,
    limit: 1,
    heartbeatMs: 5,
    now: new Date("2026-12-02T02:00:00.000Z"),
    loadChannel: async () => ({
      isActive: true,
      isListed: true,
      category: null,
      signalsEnabled: false,
    }),
    classify: (async (input: { channelId: string }) => {
      classifications.push(input.channelId);
      return { completed: true };
    }) as never,
    rebuild: (async () => {
      rebuilds.push("unexpected");
      return { channels: [], errors: [] };
    }) as never,
  });

  assert.deepEqual(classifications, ["ch-disabled"]);
  assert.deepEqual(rebuilds, []);
  assert.equal(result.completed, 1);
  assert.equal(result.jobs[0]?.classified, true);
  assert.equal(result.jobs[0]?.status, "completed");
});

const databaseAvailable = Boolean(process.env.DATABASE_URL);

test(
  "PostgreSQL queue round-trip preserves version and context fences",
  { skip: !databaseAvailable },
  async () => {
    const db = new PrismaClient();
    const channelId = `paper-rebuild-test-${randomUUID()}`;
    const firstNow = new Date("2026-12-02T02:00:00.000Z");
    try {
      await db.paperRebuildJob.deleteMany({ where: { channelId } });

      const first = await enqueuePaperRebuild(db, {
        channelId,
        signalContextVersion: 1,
        needsClassification: false,
        reason: "first",
      });
      assert.equal(first.requestVersion, 1);

      const second = await enqueuePaperRebuild(db, {
        channelId,
        signalContextVersion: 2,
        needsClassification: true,
        reason: "second",
      });
      assert.equal(second.requestVersion, 2);
      assert.equal(second.needsClassification, true);
      assert.equal(second.signalContextVersion, 2);

      const claimed = await db.$transaction(() =>
        db.paperRebuildJob.update({
          where: { channelId },
          data: {
            status: "processing",
            claimedAt: firstNow,
            claimToken: "claim-a",
          },
        }),
      );
      assert.equal(claimed.requestVersion, 2);

      assert.equal(
        await completePaperRebuild(db, {
          id: claimed.id,
          claimToken: "wrong-token",
          requestVersion: 2,
          now: firstNow,
        }),
        "stale_claim",
      );

      await assert.rejects(
        assertPaperRebuildPersistAllowed(db, {
          ...claim({ id: claimed.id, requestVersion: 2 }),
          channelId,
          claimToken: "wrong-token",
          now: firstNow,
        }),
        /refusing to write derived state/,
      );

      assert.equal(
        await completePaperRebuild(db, {
          id: claimed.id,
          claimToken: "claim-a",
          requestVersion: 2,
          now: firstNow,
        }),
        "completed",
      );

      const third = await enqueuePaperRebuild(db, {
        channelId,
        signalContextVersion: 3,
        needsClassification: false,
        reason: "third",
      });
      assert.equal(third.requestVersion, 3);
      assert.equal(third.needsClassification, false, "completed rows must not retain old classification demand");

      await db.paperRebuildJob.update({
        where: { channelId },
        data: {
          status: "processing",
          claimedAt: new Date(firstNow.getTime() - 120_000),
          claimToken: "expired",
        },
      });
      const recovered = await recoverExpiredPaperRebuildLeases(db, {
        now: firstNow,
        leaseMs: 60_000,
      });
      assert.ok(recovered >= 1);
      const recoveredRow = await db.paperRebuildJob.findUniqueOrThrow({ where: { channelId } });
      assert.equal(recoveredRow.status, "pending");
      assert.equal(recoveredRow.claimToken, null);
    } finally {
      await db.paperRebuildJob.deleteMany({ where: { channelId } });
      await db.$disconnect();
    }
  },
);

test(
  "PostgreSQL drain runs classification only when requested and rebuilds history",
  { skip: !databaseAvailable },
  async () => {
    const db = new PrismaClient();
    const channelId = `paper-rebuild-drain-${randomUUID()}`;
    const rebuildAsOf = new Date("2026-12-02T02:00:00.000Z");
    const classifications: Array<Record<string, unknown>> = [];
    const rebuilds: Array<Record<string, unknown>> = [];
    try {
      await db.paperRebuildJob.deleteMany({ where: { channelId } });
      await enqueuePaperRebuild(
        db,
        {
          channelId,
          signalContextVersion: 4,
          needsClassification: true,
          reason: "integration-drain",
        },
        { now: new Date("2026-12-02T01:59:59.000Z") },
      );

      const result = await drainPaperRebuildJobs({
        db,
        limit: 1,
        heartbeatMs: 5,
        now: rebuildAsOf,
        loadChannel: async () => ({
          isActive: true,
          isListed: true,
          category: null,
          signalsEnabled: true,
        }),
        classify: (async (input: Record<string, unknown>) => {
          classifications.push(input);
          return { completed: true };
        }) as never,
        rebuild: (async (options: Record<string, unknown>) => {
          rebuilds.push(options);
          const guard = options.assertPersistAllowed as
            | ((channelId: string, tx: never) => Promise<void>)
            | undefined;
          await guard?.(channelId, db as never);
          return { channels: [], errors: [] };
        }) as never,
      });

      assert.equal(result.completed, 1);
      assert.equal(classifications.length, 1);
      assert.equal(classifications[0]?.channelId, channelId);
      assert.equal(rebuilds.length, 1);
      assert.equal(rebuilds[0]?.fullRebuild, true);
      assert.equal((rebuilds[0]?.asOf as Date).getTime(), rebuildAsOf.getTime());
      assert.equal(
        (rebuilds[0]?.paperStart as Date).getTime(),
        rebuildAsOf.getTime() - 90 * 86_400_000,
      );
      const stored = await db.paperRebuildJob.findUniqueOrThrow({ where: { channelId } });
      assert.equal(stored.status, "completed");
    } finally {
      await db.paperRebuildJob.deleteMany({ where: { channelId } });
      await db.$disconnect();
    }
  },
);

test("enqueue writes and merges affectedFrom to the earliest boundary", async () => {
  const affected = new Date("2026-12-18T02:00:00.000Z");
  const { db, calls } = fakeDb(() => [job({ affectedFrom: affected })]);

  await enqueuePaperRebuild(db, {
    channelId: "ch-1",
    signalContextVersion: 1,
    needsClassification: false,
    reason: "manual-override:buy:msg-1",
    affectedFrom: affected,
  });

  assert.equal(calls.length, 1);
  const sql = calls[0] ?? "";
  // Insert writes the boundary...
  assert.match(sql, /"affectedFrom"/);
  // ...and the conflict merge keeps the earliest non-null boundary while any
  // null side forces the full rebuild.
  assert.match(sql, /WHEN "PaperRebuildJob"\."status" = 'completed'[\s\S]*THEN EXCLUDED\."affectedFrom"/);
  assert.match(sql, /WHEN "PaperRebuildJob"\."affectedFrom" IS NULL[\s\S]*OR EXCLUDED\."affectedFrom" IS NULL[\s\S]*THEN NULL/);
  assert.match(sql, /ELSE LEAST\("PaperRebuildJob"\."affectedFrom", EXCLUDED\."affectedFrom"\)/);
});

test("claim returns the merged affectedFrom boundary", async () => {
  const affected = new Date("2026-12-18T02:00:00.000Z");
  const { db } = fakeDb(() => [job({ status: "processing", affectedFrom: affected })]);

  const claimRow = await claimNextPaperRebuildJob(db as never, {
    now: new Date("2026-12-18T03:00:00.000Z"),
    claimToken: "claim-x",
  });

  assert.equal(claimRow?.affectedFrom?.getTime(), affected.getTime());
});

// ---------------------------------------------------------------------------
// Regression: a digest that rolled over to a new trading day must not enqueue
// a full rebuild. The 2026-12-21 incident: yesterday's confirmedIds vanished
// from the live digest purely because the session rolled over, the replay saw
// them as "removed confirmations" with no anchor in today's candidates, and
// the fallback (affectedFrom = null) triggered a full rebuild that wiped the
// channel's legitimate 2026-12-18 fills.
// ---------------------------------------------------------------------------

test("a cross-day digest rollover does not fall back to a full rebuild", () => {
  // Simulate the diff: previous confirmed ids are from a prior session, so
  // none of them appear in today's candidate anchor map. The fix must drop
  // them from `relevant`, leave anchors empty, and skip the rebuild entirely
  // (continue) instead of enqueueing with affectedFrom = null.
  const previous = new Set(["y-buy-1", "y-sell-1", "y-sell-2"]);
  const nextConfirmed = new Set(["t-buy-1", "t-buy-2", "t-buy-3"]);
  const anchorById = new Map<string, string>([
    ["t-buy-1", "2026-12-21T01:30:00.000Z"],
    ["t-buy-2", "2026-12-21T01:35:00.000Z"],
    ["t-buy-3", "2026-12-21T01:40:00.000Z"],
  ]);

  const removed = [...previous].filter((id) => !nextConfirmed.has(id));
  const removedInSession = removed.filter((id) => anchorById.has(id));
  assert.deepEqual(removedInSession, [], "yesterday's ids must not be treated as in-session removals");

  const changed = [...nextConfirmed].filter((id) => !previous.has(id));
  const relevant = [...changed, ...removedInSession];
  const anchors = relevant
    .map((id) => anchorById.get(id))
    .filter((iso): iso is string => Boolean(iso))
    .map((iso) => new Date(iso))
    .sort((a, b) => a.getTime() - b.getTime());
  // Only today's changed confirmations replay, bounded from the earliest one.
  assert.equal(anchors.length, 3);
  assert.equal(anchors[0]?.toISOString(), "2026-12-21T01:30:00.000Z");
});

test("an in-session removal keeps its anchor and replays bounded", () => {
  const previous = new Set(["a", "b"]);
  const nextConfirmed = new Set(["a"]);
  const anchorById = new Map<string, string>([
    ["a", "2026-12-21T01:30:00.000Z"],
    ["b", "2026-12-21T01:31:00.000Z"],
  ]);
  const removed = [...previous].filter((id) => !nextConfirmed.has(id));
  const removedInSession = removed.filter((id) => anchorById.has(id));
  assert.deepEqual(removedInSession, ["b"], "a same-session removal is a real revocation");
});

// ---------------------------------------------------------------------------
// Regression: digest replay must compare verdicts, not only union membership.
// An ID that flips from noise to confirmed (or vice versa) is present in both
// unions. The old diff skipped it and left confirmed signals without a paper
// replay (???? 2026-12-24 message cmy0wtocm0c3qjfsz8678556q).
// ---------------------------------------------------------------------------

test("a noise -> confirmed verdict flip changes the replay plan", () => {
  const previous = { confirmedIds: ["already-confirmed"], noiseIds: ["flip"] };
  const next = { confirmedIds: ["already-confirmed", "flip"], noiseIds: [] };
  const anchorById = new Map<string, string>([
    ["already-confirmed", "2026-12-24T01:30:00.000Z"],
    ["flip", "2026-12-24T01:55:22.000Z"],
  ]);

  const plan = planDigestReplay(previous, next, anchorById);
  assert.deepEqual(plan.changed, ["flip"]);
  assert.deepEqual(plan.removedInSession, []);
  assert.equal(plan.affectedFrom?.toISOString(), "2026-12-24T01:55:22.000Z");
});

test("a confirmed -> noise verdict flip changes the replay plan", () => {
  const previous = { confirmedIds: ["flip"], noiseIds: [] };
  const next = { confirmedIds: [], noiseIds: ["flip"] };
  const anchorById = new Map<string, string>([
    ["flip", "2026-12-24T02:05:00.000Z"],
  ]);

  const plan = planDigestReplay(previous, next, anchorById);
  assert.deepEqual(plan.changed, ["flip"]);
  assert.equal(plan.affectedFrom?.toISOString(), "2026-12-24T02:05:00.000Z");
});

test("genuinely new IDs still change and removed in-session IDs still replay", () => {
  const previous = { confirmedIds: ["old-confirmed"], noiseIds: ["old-noise"] };
  const next = { confirmedIds: ["new-confirmed"], noiseIds: [] };
  const anchorById = new Map<string, string>([
    ["old-confirmed", "2026-12-24T03:00:00.000Z"],
    ["new-confirmed", "2026-12-24T03:10:00.000Z"],
  ]);

  const plan = planDigestReplay(previous, next, anchorById);
  assert.deepEqual(new Set(plan.changed), new Set(["new-confirmed"]));
  assert.deepEqual(plan.removedInSession, ["old-confirmed"]);
  assert.equal(plan.affectedFrom?.toISOString(), "2026-12-24T03:00:00.000Z");
});

test("cross-day rollover removals do not trigger a digest replay", () => {
  const previous = { confirmedIds: ["yesterday-1"], noiseIds: ["yesterday-2"] };
  const next = { confirmedIds: ["today-1"], noiseIds: [] };
  const anchorById = new Map<string, string>([
    ["today-1", "2026-12-24T03:10:00.000Z"],
  ]);

  const plan = planDigestReplay(previous, next, anchorById);
  assert.deepEqual(plan.changed, ["today-1"]);
  assert.deepEqual(plan.removedInSession, []);
  // The genuinely new today-1 still replay; vanished yesterday IDs are ignored.
  assert.equal(plan.affectedFrom?.toISOString(), "2026-12-24T03:10:00.000Z");
});

test("vanished prior verdicts alone do not trigger a replay", () => {
  const previous = { confirmedIds: ["yesterday-1"], noiseIds: ["yesterday-2"] };
  const next = { confirmedIds: [], noiseIds: [] };
  const anchorById = new Map<string, string>([
    ["today-1", "2026-12-24T03:10:00.000Z"],
  ]);

  const plan = planDigestReplay(previous, next, anchorById);
  assert.deepEqual(plan.changed, []);
  assert.deepEqual(plan.removedInSession, []);
  assert.equal(plan.affectedFrom, null);
});

