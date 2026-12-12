import assert from "node:assert/strict";
import test from "node:test";
import { selectReadySignalLedgerVersion } from "@/lib/signal-ledger-read";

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
    ruleVersion: "2026-12-09.v15",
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