import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import {
  isSignalLedgerVersionComplete,
  readSignalLedger,
  selectReadySignalLedgerVersion,
  type ReadySignalLedgerVersion,
} from "@/lib/signal-ledger-read";
import { SIGNAL_RULE_VERSION } from "@/lib/trading-signal";

const CURRENT = "current-rules";

test("ledger selection is not ready when there are no active channels", () => {
  assert.deepEqual(selectReadySignalLedgerVersion([], 0, CURRENT), {
    ruleVersion: CURRENT,
    current: false,
    ready: false,
    completedChannelCount: 0,
  });
});

test("ledger selection prefers a fully completed current version", () => {
  assert.deepEqual(
    selectReadySignalLedgerVersion(
      [
        { ruleVersion: CURRENT, completedChannels: 3 },
        { ruleVersion: "older", completedChannels: 3 },
      ],
      3,
      CURRENT,
    ),
    {
      ruleVersion: CURRENT,
      current: true,
      ready: true,
      completedChannelCount: 3,
    },
  );
});

test("ledger selection falls back to a fully completed older version", () => {
  assert.deepEqual(
    selectReadySignalLedgerVersion(
      [
        { ruleVersion: CURRENT, completedChannels: 2 },
        { ruleVersion: "older", completedChannels: 3 },
        { ruleVersion: "oldest", completedChannels: 3 },
      ],
      3,
      CURRENT,
    ),
    {
      ruleVersion: "older",
      current: false,
      ready: true,
      completedChannelCount: 3,
    },
  );
});

test("ledger selection stays not ready if every listed version is incomplete", () => {
  assert.deepEqual(
    selectReadySignalLedgerVersion(
      [
        { ruleVersion: CURRENT, completedChannels: 2 },
        { ruleVersion: "older", completedChannels: 2 },
      ],
      3,
      CURRENT,
    ),
    {
      ruleVersion: CURRENT,
      current: false,
      ready: false,
      completedChannelCount: 2,
    },
  );
});

test("ledger completeness measures coverage, not whether this is the newest version", () => {
  const fallback: ReadySignalLedgerVersion = {
    ruleVersion: "older",
    current: false,
    ready: true,
    activeChannelCount: 3,
    completedChannelCount: 3,
  };
  assert.equal(isSignalLedgerVersionComplete(fallback), true);
  assert.equal(
    isSignalLedgerVersionComplete({
      ...fallback,
      current: true,
      completedChannelCount: 2,
    }),
    false,
  );
  assert.equal(isSignalLedgerVersionComplete({ ...fallback, ready: false }), false);
});

test("ledger selection ignores a prior context because callers only pass compatible rows", () => {
  // The SQL resolver filters run.signalContextVersion = channel.signalContextVersion
  // before constructing candidates. This assertion protects the boundary: once
  // context no longer matches, an otherwise complete old row is simply absent.
  assert.deepEqual(
    selectReadySignalLedgerVersion(
      [{ ruleVersion: CURRENT, completedChannels: 1 }],
      2,
      CURRENT,
    ),
    {
      ruleVersion: CURRENT,
      current: false,
      ready: false,
      completedChannelCount: 1,
    },
  );
});

test("resolver keeps the active-channel denominator when there are no completed runs", async () => {
  const { resolveReadySignalLedgerVersion } = await import("@/lib/signal-ledger-read");
  const queries: string[] = [];
  const db = {
    $queryRaw: async (query: TemplateStringsArray) => {
      const sql = query.join("?");
      queries.push(sql);
      if (sql.includes('COUNT(*)::bigint AS "activeChannels"')) {
        return [{ activeChannels: 4 as unknown as bigint }];
      }
      return [];
    },
  } as never;

  assert.deepEqual(await resolveReadySignalLedgerVersion(db), {
    ruleVersion: SIGNAL_RULE_VERSION,
    current: false,
    ready: false,
    activeChannelCount: 4,
    completedChannelCount: 0,
  });
  assert.equal(queries.length, 2);
});

test("readiness denominator matches the classification scope (category IS NULL)", async () => {
  const { resolveReadySignalLedgerVersion } = await import("@/lib/signal-ledger-read");
  const queries: string[] = [];
  const db = {
    $queryRaw: async (query: TemplateStringsArray) => {
      const sql = query.join("?");
      queries.push(sql);
      if (sql.includes('COUNT(*)::bigint AS "activeChannels"')) {
        return [{ activeChannels: 2 as unknown as bigint }];
      }
      return [];
    },
  } as never;

  await resolveReadySignalLedgerVersion(db);
  // Both the denominator and the completed-run CTE must exclude non-KOL
  // channels (the 7x24 news channel), or "ready" is impossible to reach and
  // every ledger-backed page renders empty.
  assert.equal(queries.length, 2);
  for (const sql of queries) {
    assert.ok(
      sql.includes("category IS NULL"),
      `expected category IS NULL in SQL: ${sql}`,
    );
  }
});

test("message decision lookup is read-only and scoped to the ready live ledger", async () => {
  const { readMessageSignalDecisions } = await import("@/lib/signal-ledger-read");
  const calls: Array<{ sql: string; values: readonly unknown[] }> = [];
  const db = {
    $queryRaw: async (query: TemplateStringsArray, ...values: unknown[]) => {
      calls.push({ sql: query.join("?"), values });
      return [{
        sourceId: "m-1",
        action: "buy",
        confidence: 0.91,
        matchedJson: '["买入", "加仓"]',
      }];
    },
  } as never;

  const decisions = await readMessageSignalDecisions({
    messageIds: ["m-1", "m-2"],
    channelId: "ch-1",
    version: { ruleVersion: "rules-ready", ready: true },
    db,
  });

  assert.deepEqual(decisions.get("m-1"), {
    action: "buy",
    matched: ["买入", "加仓"],
    confidence: 0.91,
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /ledger\."sourceTable" = 'Message'/);
  assert.match(calls[0].sql, /ledger\."channelId" = \?/);
  assert.match(calls[0].sql, /ledger\."ruleVersion" = \?/);
  assert.match(
    calls[0].sql,
    /ledger\."signalContextVersion" = channel\."signalContextVersion"/,
  );
  assert.match(calls[0].sql, /channel\."isActive" = TRUE/);
  assert.match(calls[0].sql, /channel\."isListed" = TRUE/);
  assert.match(calls[0].sql, /channel\.category IS NULL/);
  assert.equal(calls[0].values[0], "ch-1");
  const messageIdJoin = calls[0].values[1] as {
    strings: readonly string[];
    values: readonly string[];
  };
  assert.deepEqual(messageIdJoin.strings, ["", ",", ""]);
  assert.deepEqual(messageIdJoin.values, ["m-1", "m-2"]);
  assert.equal(calls[0].values[2], "rules-ready");
});

test("ledger watermark binds UTC wall-clock text for timezone-less columns", async () => {
  const { resolveSignalLedgerWatermark } = await import("@/lib/signal-ledger-read");
  const calls: Array<{ sql: string; values: readonly unknown[] }> = [];
  const db = {
    $queryRaw: async (query: TemplateStringsArray, ...values: unknown[]) => {
      calls.push({ sql: query.join("?"), values });
      return [{ decidedAtMax: null }];
    },
  } as never;

  await resolveSignalLedgerWatermark({
    start: new Date("2026-12-15T01:25:00.000Z"),
    end: new Date("2026-12-15T07:00:00.000Z"),
    channelIds: ["ch-1"],
    db,
  });

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].values.slice(0, 2), [
    "2026-12-15T01:25:00.000",
    "2026-12-15T07:00:00.000",
  ]);
  assert.doesNotMatch(calls[0].sql, /2026-12-15T01:25:00\.000Z/);
});

test("ledger read binds UTC wall-clock text instead of Date objects", async () => {
  const { readSignalLedger } = await import("@/lib/signal-ledger-read");
  const calls: Array<{ sql: string; values: readonly unknown[] }> = [];
  const db = {
    $queryRaw: async (query: TemplateStringsArray, ...values: unknown[]) => {
      calls.push({ sql: query.join("?"), values });
      return [];
    },
  } as never;

  await readSignalLedger({
    start: new Date("2026-12-15T01:25:00.000Z"),
    end: new Date("2026-12-15T07:00:00.000Z"),
    channelIds: null,
    actions: ["buy", "sell"],
    readyVersion: {
      ruleVersion: "rules-ready",
      activeChannelCount: 1,
      completedChannelCount: 1,
      current: true,
      ready: true,
    },
    db,
  });

  assert.equal(calls.length, 1);
  const values = calls[0].values as unknown[];
  assert.ok(values.includes("2026-12-15T01:25:00.000"));
  assert.ok(values.includes("2026-12-15T07:00:00.000"));
  assert.ok(values.every((value) => !(value instanceof Date)));
  assert.match(calls[0].sql, />= \?\:\:timestamp/);
  assert.match(calls[0].sql, /<= \?\:\:timestamp/);
});


test("a ledger read reports its own cost, so a slow page can be attributed", async () => {
  const lines: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => {
    lines.push(args.map((value) => String(value)).join(" "));
  };
  const readyVersion: ReadySignalLedgerVersion = {
    ruleVersion: CURRENT,
    current: true,
    ready: true,
    completedChannelCount: 1,
    activeChannelCount: 1,
  };
  const db = {
    $queryRaw: async () => [],
  } as unknown as PrismaClient;
  try {
    const result = await readSignalLedger({
      start: new Date("2026-12-15T01:00:00.000Z"),
      end: new Date("2026-12-15T02:00:00.000Z"),
      channelIds: ["chan_1"],
      actions: ["buy", "sell"],
      readyVersion,
      db,
    });
    assert.equal(result.rows.length, 0);
  } finally {
    console.log = original;
  }
  const line = lines.find((entry) => entry.includes("ledger_read"));
  assert.ok(line, "the ledger read did not report its cost");
  const payload = JSON.parse(line);
  assert.equal(payload.scope, "signal_ledger");
  assert.equal(payload.message, "ledger_read");
  assert.equal(payload.ruleVersion, CURRENT);
  assert.equal(typeof payload.readMs, "number");
  assert.equal(payload.rows, 0);
});
