import assert from "node:assert/strict";
import test from "node:test";
import {
  buildChannelClassificationRunKey,
  captureSignalClassificationSnapshot,
  parseChannelClassificationRunKey,
  classifySourceBatch,
  classifySourceRow,
  nextClassificationRunState,
  prepareSignalClassificationRun,
  resolveClassificationReportSource,
  type ClassificationRunRecord,
  type ClassificationSourceRow,
} from "@/lib/signal-classification";
import {
  buildLegacySignalClassificationCounts,
  type LegacyClassificationCount,
} from "@/lib/signal-classification-report";
import { SIGNAL_RULE_VERSION } from "@/lib/trading-signal";

const at = new Date("2026-11-19T14:15:00.000Z");

function runRecord(overrides: Partial<ClassificationRunRecord> = {}): ClassificationRunRecord {
  return {
    id: "run_1",
    runKey: "corpus-v4",
    ruleVersion: "test.v4",
    channelId: null,
    signalContextVersion: null,
    status: "paused",
    snapshotAt: at,
    messageMaxId: "msg_5",
    historyMaxId: "history_9",
    initialMessageCursor: null,
    initialHistoryCursor: null,
    messageCursor: "msg_3",
    historyCursor: null,
    messageDone: 3,
    historyDone: 0,
    messageSkipped: 0,
    historySkipped: 0,
    messageComplete: false,
    historyComplete: false,
    messageLedgerCount: 3,
    historyLedgerCount: 0,
    lastError: null,
    startedAt: at,
    updatedAt: at,
    completedAt: null,
    ...overrides,
  };
}

function row(overrides: Partial<ClassificationSourceRow> = {}): ClassificationSourceRow {
  return {
    sourceTable: "Message",
    sourceId: "msg_1",
    messageId: "msg_1",
    originalMessageId: null,
    feishuMsgId: "fs_1",
    channelId: "ch_1",
    channelName: "测试频道",
    kolNickname: null,
    signalContextVersion: 1,
    messageAt: at,
    content: "今天买入北方华创 002371",
    ocrTexts: [],
    context: "",
    ...overrides,
  };
}

test("classifies a hit with immutable source trace fields and evidence", () => {
  const decision = classifySourceRow(row(), { decidedAt: at });
  assert.equal(decision.outcome, "classified");
  assert.equal(decision.action, "buy");
  assert.equal(decision.messageId, "msg_1");
  assert.equal(decision.originalMessageId, null);
  assert.equal(decision.ruleVersion, SIGNAL_RULE_VERSION);
  assert.equal(decision.decidedAt.toISOString(), at.toISOString());
  const matched = JSON.parse(decision.matchedJson ?? "[]") as string[];
  assert.ok(matched.includes("买入"));
  const evidence = JSON.parse(decision.evidenceJson ?? "[]") as Array<{ start: number; end: number; term: string }>;
  const buy = evidence.find((item) => item.term === "买入");
  assert.ok(buy);
  assert.equal(row().content.slice(buy!.start, buy!.end), "买入");
});

test("keeps no-hit rows explicit as unresolved instead of dropping them", () => {
  const decision = classifySourceRow(row({ sourceId: "msg_2", content: "今天天气不错" }));
  assert.equal(decision.outcome, "unresolved");
  assert.equal(decision.action, null);
  assert.equal(decision.confidence, null);
  assert.equal(decision.matchedJson, null);
  assert.equal(decision.evidenceJson, null);
});

test("empty source is an explicit exclusion, not a silent omission", () => {
  const decision = classifySourceRow(row({ sourceId: "msg_3", content: "<img src='x' />" }));
  assert.equal(decision.outcome, "excluded");
  assert.equal(decision.exclusionCode, "empty_content");
});

test("archived rows retain originalMessageId separately from sourceId", () => {
  const decision = classifySourceRow(row({
    sourceTable: "MessageHistory",
    sourceId: "history_1",
    messageId: null,
    originalMessageId: "original_1",
    content: "明日计划：低吸 600519",
  }));
  assert.equal(decision.sourceTable, "MessageHistory");
  assert.equal(decision.sourceId, "history_1");
  assert.equal(decision.messageId, null);
  assert.equal(decision.originalMessageId, "original_1");
  assert.equal(decision.outcome, "classified");
});

test("OCR text is combined once and evidence stays source-relative", () => {
  const decision = classifySourceRow(row({ content: "图片", ocrTexts: ["买入 600519", "买入 600519"] }));
  assert.equal(decision.outcome, "classified");
  const evidence = JSON.parse(decision.evidenceJson ?? "[]") as Array<{ start: number; end: number; term: string }>;
  assert.ok(evidence.length > 0);
  assert.ok(evidence.every((item) => item.start < item.end));
});

test("rule version is persisted on every outcome", () => {
  for (const content of ["买入 600519", "今天天气不错", ""]) {
    const decision = classifySourceRow(row({ content }), { ruleVersion: "test.v9" });
    assert.equal(decision.ruleVersion, "test.v9");
  }
});

test("classification persists the validated channel context version", () => {
  const decision = classifySourceRow(row({ signalContextVersion: 7 }), {
    ruleVersion: "test.v9",
    signalContextVersion: 7,
  });
  assert.equal(decision.channelId, "ch_1");
  assert.equal(decision.signalContextVersion, 7);
});

test("run state advances Message to MessageHistory when the batch limit lands on the final page", () => {
  const afterMessages = nextClassificationRunState(
    { messageCursor: null, historyCursor: null, messageComplete: false, historyComplete: false },
    { done: true, nextCursor: "msg_last" },
  );
  assert.equal(afterMessages.messageCursor, "msg_last");
  assert.equal(afterMessages.messageComplete, true);
  assert.equal(afterMessages.historyComplete, false);

  const afterHistory = nextClassificationRunState(afterMessages, { done: true, nextCursor: "history_last" });
  assert.equal(afterHistory.historyCursor, "history_last");
  assert.equal(afterHistory.historyComplete, true);
});

test("resume does not restart a completed Message table", () => {
  const state = nextClassificationRunState(
    { messageCursor: "msg_last", historyCursor: "history_mid", messageComplete: true, historyComplete: false },
    { done: false, nextCursor: "history_next" },
  );
  assert.equal(state.messageCursor, "msg_last");
  assert.equal(state.historyCursor, "history_next");
  assert.equal(state.historyComplete, false);
});

test("snapshot ownership keeps a live row in Message even after it is archived", () => {
  const owned = resolveClassificationReportSource(
    { liveMessageId: "msg_4", originalMessageId: "msg_4" },
    { messageMaxId: "msg_5", historyMaxId: "history_9", snapshotAt: at },
  );
  assert.deepEqual(owned, { sourceTable: "Message", sourceId: "msg_4" });
  assert.deepEqual(resolveClassificationReportSource(
    { historyId: "history_3", originalMessageId: "msg_4", archivedAt: new Date(at.getTime() + 1000) },
    { messageMaxId: "msg_5", historyMaxId: "history_9", snapshotAt: at },
  ), { sourceTable: "Message", sourceId: "msg_4" });
});

test("snapshot ownership assigns pre-snapshot archive rows to MessageHistory only", () => {
  const owned = resolveClassificationReportSource(
    { historyId: "history_2", originalMessageId: "msg_8", archivedAt: new Date(at.getTime() - 1000) },
    { messageMaxId: "msg_5", historyMaxId: "history_9", snapshotAt: at },
  );
  assert.deepEqual(owned, { sourceTable: "MessageHistory", sourceId: "history_2" });
});

test("snapshot ownership excludes rows first observed after the boundary", () => {
  assert.equal(resolveClassificationReportSource(
    { liveMessageId: "msg_6" },
    { messageMaxId: "msg_5", historyMaxId: "history_9", snapshotAt: at },
  ), null);
  assert.equal(resolveClassificationReportSource(
    { historyId: "history_z", originalMessageId: "msg_z", archivedAt: new Date(at.getTime() + 1000) },
    { messageMaxId: "msg_5", historyMaxId: "history_a", snapshotAt: at },
  ), null);
});

test("report ownership keeps a snapshot-live row archived during the run", () => {
  assert.deepEqual(resolveClassificationReportSource(
    { historyId: "history_4", originalMessageId: "msg_4", archivedAt: new Date(at.getTime() + 1000) },
    { messageMaxId: "msg_5", historyMaxId: "history_9", snapshotAt: at },
  ), { sourceTable: "Message", sourceId: "msg_4" });
});

test("report ownership keeps a genuine pre-snapshot archive in MessageHistory", () => {
  assert.deepEqual(resolveClassificationReportSource(
    { historyId: "history_2", originalMessageId: "msg_8", archivedAt: new Date(at.getTime() - 1000) },
    { messageMaxId: "msg_5", historyMaxId: "history_9", snapshotAt: at },
  ), { sourceTable: "MessageHistory", sourceId: "history_2" });
});

test("report ownership does not duplicate a live message and its archive copy", () => {
  assert.equal(resolveClassificationReportSource(
    {
      historyId: "history_4",
      originalMessageId: "msg_4",
      archivedAt: new Date(at.getTime() + 1000),
      currentMessageExists: true,
    },
    { messageMaxId: "msg_5", historyMaxId: "history_9", snapshotAt: at },
  ), null);
});

test("report ownership treats an archive at the snapshot instant as Message", () => {
  assert.deepEqual(resolveClassificationReportSource(
    { historyId: "history_4", originalMessageId: "msg_4", archivedAt: at },
    { messageMaxId: "msg_5", historyMaxId: "history_9", snapshotAt: at },
  ), { sourceTable: "Message", sourceId: "msg_4" });
});

test("coverage counts a channel/month with several source rows once", () => {
  const source: LegacyClassificationCount[] = [
    { channelId: "ch_1", month: "2026-11-01", count: 2 },
    { channelId: "ch_1", month: "2026-11-01", count: 3 },
  ];
  const ledger: LegacyClassificationCount[] = [
    { channelId: "ch_1", month: "2026-11-01", count: 1 },
    { channelId: "ch_1", month: "2026-11-01", count: 4 },
  ];

  const counts = buildLegacySignalClassificationCounts("test.v1", source, ledger);
  assert.equal(counts.sourceRows, 5);
  assert.equal(counts.accountedRows, 5);
  assert.equal(counts.balanced, true);
});

test("reconciliation reports a source row missing from the ledger", () => {
  const source: LegacyClassificationCount[] = [
    { channelId: "ch_1", month: "2026-11-01", count: 3 },
  ];
  const ledger: LegacyClassificationCount[] = [
    { channelId: "ch_1", month: "2026-11-01", count: 2 },
  ];

  const counts = buildLegacySignalClassificationCounts("test.v1", source, ledger);
  assert.equal(counts.missingRows, 1);
  assert.equal(counts.balanced, false);
});

test("classified and unresolved rows both satisfy the source ledger balance", () => {
  const source: LegacyClassificationCount[] = [
    { channelId: "ch_1", month: "2026-11-01", count: 2 },
  ];
  const ledger: LegacyClassificationCount[] = [
    { channelId: "ch_1", month: "2026-11-01", count: 2 },
  ];

  const counts = buildLegacySignalClassificationCounts("test.v1", source, ledger);
  assert.equal(counts.missingRows, 0);
  assert.equal(counts.extraRows, 0);
  assert.equal(counts.balanced, true);
});

test("snapshot capture reads both watermarks from one clock observation and normalizes empty tables", async () => {
  let queryCalls = 0;
  const db = {
    async $queryRaw() {
      queryCalls += 1;
      return [{ snapshotAt: at, messageMaxId: null, historyMaxId: null }];
    },
  } as never;

  const boundary = await captureSignalClassificationSnapshot(db);
  assert.equal(queryCalls, 1);
  assert.equal(boundary.snapshotAt.toISOString(), at.toISOString());
  assert.equal(boundary.messageMaxId, "");
  assert.equal(boundary.historyMaxId, "");
});

test("snapshot capture probes the primary key backwards instead of scanning for MAX(id)", async () => {
  let sql = "";
  const db = {
    async $queryRaw(strings: TemplateStringsArray) {
      sql = strings.join("?");
      return [{ snapshotAt: at, messageMaxId: "msg_snapshot", historyMaxId: "history_snapshot" }];
    },
  } as never;

  await captureSignalClassificationSnapshot(db);

  // MAX(id) with a non-id ownership predicate makes PostgreSQL scan every
  // matching heap row (15s at 314k messages). Ordered pkey probes are ~300ms.
  assert.equal(/MAX\(message\.id\)|MAX\(history\.id\)/.test(sql), false);
  assert.match(sql, /ORDER BY message\.id DESC\s+LIMIT 1/);
  assert.match(sql, /ORDER BY history\.id DESC\s+LIMIT 1/);
  assert.equal((sql.match(/clock_timestamp\(\)/g) ?? []).length, 1);
});

test("run preparation gets an explicit transaction budget instead of the 5s default", async () => {
  let options: { timeout?: number } | undefined;
  const tx = {
    signalClassificationRun: {
      async findUnique() { return null; },
      async create({ data }: { data: Record<string, unknown> }) {
        return runRecord({ ...data, status: "running" } as Partial<ClassificationRunRecord>);
      },
    },
    async $queryRaw() {
      return [{ snapshotAt: at, messageMaxId: "msg_snapshot", historyMaxId: "history_snapshot" }];
    },
  };
  const db = {
    async $transaction<T>(callback: (client: typeof tx) => Promise<T>, opts?: { timeout?: number }) {
      options = opts;
      return callback(tx);
    },
  } as never;

  await prepareSignalClassificationRun({ runKey: "timeout-run", ruleVersion: "test.v4", db });
  assert.equal(options?.timeout, 60_000);
});

test("new classification run captures its boundary once inside the transaction", async () => {
  let queryCalls = 0;
  let created = { messageMaxId: null as string | null, historyMaxId: null as string | null };
  const tx = {
    signalClassificationRun: {
      async findUnique() { return null; },
      async create({ data }: { data: Record<string, unknown> }) {
        created = {
          messageMaxId: data.messageMaxId as string | null,
          historyMaxId: data.historyMaxId as string | null,
        };
        return runRecord({ ...data, status: "running" } as Partial<ClassificationRunRecord>);
      },
    },
    async $queryRaw() {
      queryCalls += 1;
      return [{ snapshotAt: at, messageMaxId: "msg_snapshot", historyMaxId: "history_snapshot" }];
    },
  };
  const db = {
    async $transaction<T>(callback: (client: typeof tx) => Promise<T>) { return callback(tx); },
  } as never;

  const run = await prepareSignalClassificationRun({
    runKey: "new-run",
    ruleVersion: "test.v4",
    db,
  });
  assert.equal(queryCalls, 1);
  assert.equal(run.snapshotAt.toISOString(), at.toISOString());
  assert.equal(created.messageMaxId, "msg_snapshot");
  assert.equal(created.historyMaxId, "history_snapshot");
});

test("new incremental run persists immutable start cursors and initializes work cursors once", async () => {
  const created: Record<string, unknown> = {};
  const tx = {
    signalClassificationRun: {
      async findUnique() { return null; },
      async create({ data }: { data: Record<string, unknown> }) {
        Object.assign(created, data);
        return runRecord({ ...data, status: "running" } as Partial<ClassificationRunRecord>);
      },
    },
    async $queryRaw() {
      return [{ snapshotAt: at, messageMaxId: "msg_snapshot", historyMaxId: "history_snapshot" }];
    },
  };
  const db = {
    async $transaction<T>(callback: (client: typeof tx) => Promise<T>) { return callback(tx); },
  } as never;

  await prepareSignalClassificationRun({
    runKey: "incremental-run",
    ruleVersion: "test.v4",
    initialMessageCursor: "msg_start",
    initialHistoryCursor: "history_start",
    db,
  });

  assert.equal(created.initialMessageCursor, "msg_start");
  assert.equal(created.initialHistoryCursor, "history_start");
  assert.equal(created.messageCursor, "msg_start");
  assert.equal(created.historyCursor, "history_start");
});

test("resuming an incremental run never rewrites its immutable start cursors", async () => {
  const persisted = runRecord({
    initialMessageCursor: "msg_start",
    initialHistoryCursor: "history_start",
    messageCursor: "msg_current",
    historyCursor: "history_current",
  });
  const updateData: Record<string, unknown> = {};
  const tx = {
    signalClassificationRun: {
      async findUnique() { return persisted; },
      async update({ data }: { data: Record<string, unknown> }) {
        Object.assign(updateData, data);
        return { ...persisted, ...data };
      },
    },
  };
  const db = {
    async $transaction<T>(callback: (client: typeof tx) => Promise<T>) { return callback(tx); },
  } as never;

  const run = await prepareSignalClassificationRun({
    runKey: persisted.runKey,
    ruleVersion: persisted.ruleVersion,
    initialMessageCursor: "msg_ignored",
    initialHistoryCursor: "history_ignored",
    db,
  });

  assert.equal(run.initialMessageCursor, "msg_start");
  assert.equal(run.initialHistoryCursor, "history_start");
  assert.equal(updateData.initialMessageCursor, undefined);
  assert.equal(updateData.initialHistoryCursor, undefined);
  assert.equal(updateData.messageCursor, undefined);
  assert.equal(updateData.historyCursor, undefined);
});

test("resumed classification run reuses its persisted boundary without a new query", async () => {
  let queryCalls = 0;
  const persisted = runRecord();
  const tx = {
    signalClassificationRun: {
      async findUnique() { return persisted; },
      async update({ data }: { data: Partial<ClassificationRunRecord> }) {
        return { ...persisted, ...data };
      },
    },
    async $queryRaw() {
      queryCalls += 1;
      throw new Error("resume must not recapture the boundary");
    },
  };
  const db = {
    async $transaction<T>(callback: (client: typeof tx) => Promise<T>) { return callback(tx); },
  } as never;

  const run = await prepareSignalClassificationRun({
    runKey: persisted.runKey,
    ruleVersion: persisted.ruleVersion,
    db,
  });
  assert.equal(queryCalls, 0);
  assert.equal(run.snapshotAt.toISOString(), at.toISOString());
  assert.equal(run.messageMaxId, "msg_5");
});

test("completed classification run is returned without reopening or recapturing", async () => {
  const completed = runRecord({ status: "completed", messageComplete: true, historyComplete: true });
  const tx = {
    signalClassificationRun: {
      async findUnique() { return completed; },
      async update() { throw new Error("completed run must not be reopened"); },
    },
    async $queryRaw() { throw new Error("completed run must not be recaptured"); },
  };
  const db = {
    async $transaction<T>(callback: (client: typeof tx) => Promise<T>) { return callback(tx); },
  } as never;

  const run = await prepareSignalClassificationRun({
    runKey: completed.runKey,
    ruleVersion: completed.ruleVersion,
    db,
  });
  assert.equal(run.status, "completed");
});

test("legacy classification run without a persisted boundary fails closed", async () => {
  const legacy = runRecord({ messageMaxId: null });
  const tx = {
    signalClassificationRun: {
      async findUnique() { return legacy; },
    },
    async $queryRaw() { throw new Error("legacy run must not acquire a boundary"); },
  };
  const db = {
    async $transaction<T>(callback: (client: typeof tx) => Promise<T>) { return callback(tx); },
  } as never;

  await assert.rejects(
    prepareSignalClassificationRun({ runKey: legacy.runKey, ruleVersion: legacy.ruleVersion, db }),
    /create a new run/,
  );
});

test("channel classification run keys round-trip only channel-scoped identities", () => {
  const identity = { channelId: "ch_1", signalContextVersion: 7, ruleVersion: "rules.v9" };
  const runKey = buildChannelClassificationRunKey(identity);
  assert.equal(runKey, "channel-context:ch_1:7:rules.v9");
  assert.deepEqual(parseChannelClassificationRunKey(`  ${runKey}  `), identity);
  assert.equal(parseChannelClassificationRunKey("corpus-v4"), null);
  assert.equal(parseChannelClassificationRunKey("channel-context:ch_1:0:rules.v9"), null);
  assert.equal(parseChannelClassificationRunKey("channel-context:ch_1:1.5:rules.v9"), null);
  assert.throws(() => buildChannelClassificationRunKey({ ...identity, channelId: " " }));
  assert.throws(() => buildChannelClassificationRunKey({ ...identity, ruleVersion: " " }));
  assert.throws(() => buildChannelClassificationRunKey({ ...identity, signalContextVersion: 0 }));
});

test("classification scope parameters must be supplied together", async () => {
  await assert.rejects(
    prepareSignalClassificationRun({ runKey: "channel-only", ruleVersion: "test.v4", channelId: "ch_1", db: {} as never }),
    /provided together/,
  );
  await assert.rejects(
    prepareSignalClassificationRun({ runKey: "context-only", ruleVersion: "test.v4", signalContextVersion: 1, db: {} as never }),
    /provided together/,
  );
});

test("preparation locks and validates the channel context inside its transaction", async () => {
  const events: string[] = [];
  const tx = {
    async $queryRaw() {
      events.push("lock");
      return [{ id: "ch_1", signalContextVersion: 3 }];
    },
    signalClassificationRun: {
      async findUnique() { events.push("find"); return null; },
      async create({ data }: { data: Record<string, unknown> }) {
        events.push("create");
        return runRecord({ ...data, status: "running" } as Partial<ClassificationRunRecord>);
      },
    },
  };
  const db = {
    async $transaction<T>(callback: (client: typeof tx) => Promise<T>) {
      events.push("transaction");
      return callback(tx);
    },
  } as never;

  const run = await prepareSignalClassificationRun({
    runKey: "channel-context:ch_1:3:test.v4",
    ruleVersion: "test.v4",
    channelId: "ch_1",
    signalContextVersion: 3,
    db,
  });
  assert.deepEqual(events, ["transaction", "lock", "find", "lock", "create"]);
  assert.equal(run.channelId, "ch_1");
  assert.equal(run.signalContextVersion, 3);
});

test("persisted classification run scope cannot be borrowed by another channel", async () => {
  const persisted = runRecord({ channelId: "ch_1", signalContextVersion: 3 });
  const tx = {
    async $queryRaw() { return [{ id: "ch_1", signalContextVersion: 3 }]; },
    signalClassificationRun: { async findUnique() { return persisted; } },
  };
  const db = {
    async $transaction<T>(callback: (client: typeof tx) => Promise<T>) { return callback(tx); },
  } as never;

  await assert.rejects(
    prepareSignalClassificationRun({
      runKey: persisted.runKey,
      ruleVersion: persisted.ruleVersion,
      channelId: "ch_2",
      signalContextVersion: 3,
      db,
    }),
    /channel ch_2 resolved to ch_1/,
  );
});

test("a canonical run key cannot resume a run persisted for another channel", async () => {
  // The run key names ch_1, but the persisted record is ch_2. Preparation
  // must reject the key/scope disagreement instead of trusting the key text.
  const persisted = runRecord({ channelId: "ch_2", signalContextVersion: 3 });
  const tx = { signalClassificationRun: { async findUnique() { return persisted; } } };
  const db = {
    async $transaction<T>(callback: (client: typeof tx) => Promise<T>) { return callback(tx); },
    async $queryRaw() { return [{ id: "ch_2", signalContextVersion: 3 }]; },
  } as never;

  await assert.rejects(
    prepareSignalClassificationRun({
      runKey: "channel-context:ch_1:3:test.v4",
      ruleVersion: persisted.ruleVersion,
      channelId: "ch_2",
      signalContextVersion: 3,
      db,
    }),
    /does not match its channel scope/,
  );
});
test("persisted classification run rejects a different signal context version", async () => {
  const persisted = runRecord({ channelId: "ch_1", signalContextVersion: 3 });
  const tx = {
    async $queryRaw() { return [{ id: "ch_1", signalContextVersion: 4 }]; },
    signalClassificationRun: { async findUnique() { return persisted; } },
  };
  const db = {
    async $transaction<T>(callback: (client: typeof tx) => Promise<T>) { return callback(tx); },
  } as never;

  await assert.rejects(
    prepareSignalClassificationRun({
      runKey: "channel-context:ch_1:4:test.v4",
      ruleVersion: persisted.ruleVersion,
      channelId: "ch_1",
      signalContextVersion: 4,
      db,
    }),
    /belongs to signal context 3, not 4/,
  );
});
test("classification batch rejects rows outside the requested channel", async () => {
  const db = {
    async $queryRaw(strings: TemplateStringsArray) {
      if (!/FROM "Message" AS message/.test(strings.join("?"))) return [];
      return [{ id: "msg_1", feishuMsgId: "fs_1", content: "buy 600519", messageAt: at, channelId: "ch_2", channelName: "other", kolNickname: null, signalContextVersion: 3, imagesJson: "[]" }];
    },
  };

  await assert.rejects(
    classifySourceBatch({ sourceTable: "Message", messageMaxId: "msg_9", snapshotAt: at, channelId: "ch_1", signalContextVersion: 3, db: db as never }),
    /escaped channel scope ch_1/,
  );
});

test("classification batch rejects a context change during the run", async () => {
  const db = {
    async $queryRaw(strings: TemplateStringsArray) {
      if (!/FROM "Message" AS message/.test(strings.join("?"))) return [];
      return [{ id: "msg_1", feishuMsgId: "fs_1", content: "buy 600519", messageAt: at, channelId: "ch_1", channelName: "one", kolNickname: null, signalContextVersion: 4, imagesJson: "[]" }];
    },
  };

  await assert.rejects(
    classifySourceBatch({ sourceTable: "Message", messageMaxId: "msg_9", snapshotAt: at, channelId: "ch_1", signalContextVersion: 3, db: db as never }),
    /signal context changed during classification/,
  );
});
test("batch loading bounds each source arm and preserves archive OCR ownership", async () => {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const db = {
    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      statements.push({ sql: strings.join("?"), values });
      return [];
    },
  };

  await classifySourceBatch({
    sourceTable: "Message",
    messageMaxId: "msg_9",
    snapshotAt: at,
    db: db as never,
  });

  assert.equal(statements.length, 2);
  const [live, archived] = statements as [
    { sql: string; values: unknown[] },
    { sql: string; values: unknown[] },
  ];
  assert.match(live!.sql, /FROM "Message" AS message/);
  assert.match(live!.sql, /FROM "MessageImage" AS image/);
  assert.match(live!.sql, /channel\."isActive" = TRUE/);
  assert.match(live!.sql, /channel\."isListed" = TRUE/);
  assert.match(live!.sql, /channel\.category IS NULL/);
  assert.match(live!.sql, /ORDER BY message\.id ASC\s+LIMIT \?/);
  assert.doesNotMatch(live!.sql, /UNION ALL/);

  // MessageImage cascades with Message, so an archived row must keep using the
  // imagesJson that archiving copied. Recomputing it from MessageImage would
  // silently drop OCR after the live row is deleted.
  assert.match(archived!.sql, /history\."imagesJson"/);
  assert.doesNotMatch(archived!.sql, /FROM "MessageImage"/);
  assert.match(archived!.sql, /channel\."isActive" = TRUE/);
  assert.match(archived!.sql, /channel\."isListed" = TRUE/);
  assert.match(archived!.sql, /channel\.category IS NULL/);
  assert.match(archived!.sql, /WHERE current_message\.id = history\."originalMessageId"/);
  assert.match(archived!.sql, /ORDER BY history\.id ASC\s+LIMIT \?/);
});

test("batch probe distinguishes an exact final page from a full page with more rows", async () => {
  const page = Array.from({ length: 3 }, (_, index) => ({
    id: `msg_${index + 1}`,
    originalMessageId: null,
    feishuMsgId: `fs_${index + 1}`,
    content: "今天天气不错",
    messageAt: at,
    channelId: "ch_1",
    channelName: "one",
    imagesJson: "[]",
  }));
  let liveRows: typeof page = [];
  const db = {
    async $queryRaw(strings: TemplateStringsArray) {
      if (!/FROM "Message" AS message/.test(strings.join("?"))) return [];
      return liveRows;
    },
    signalClassification: {
      async createMany({ data }: { data: Array<Record<string, unknown>> }) {
        return { count: data.length };
      },
    },
  };

  const originalQueryRaw = db.$queryRaw.bind(db);
  db.$queryRaw = async (strings: TemplateStringsArray) => {
    if (/FROM UNNEST/.test(strings.join("?"))) return [];
    return originalQueryRaw(strings);
  };

  liveRows = page.slice(0, 2);
  const finalPage = await classifySourceBatch({
    sourceTable: "Message",
    messageMaxId: "msg_9",
    snapshotAt: at,
    batchSize: 2,
    db: db as never,
  });
  assert.equal(finalPage.scanned, 2);
  assert.equal(finalPage.nextCursor, "msg_2");
  assert.equal(finalPage.done, true);

  liveRows = page;
  const moreRows = await classifySourceBatch({
    sourceTable: "Message",
    messageMaxId: "msg_9",
    snapshotAt: at,
    batchSize: 2,
    db: db as never,
  });
  assert.equal(moreRows.scanned, 2);
  assert.equal(moreRows.nextCursor, "msg_2");
  assert.equal(moreRows.done, false);
});

test("snapshot-live rows archived mid-run keep Message identity while using archive cursors", async () => {
  let decisions: Array<Record<string, unknown>> = [];
  const db = {
    async $queryRaw(strings: TemplateStringsArray) {
      const sql = strings.join("?");
      if (/FROM "Message" AS message/.test(sql)) return [];
      if (/FROM "MessageHistory" AS history/.test(sql)) {
        return [{
          id: "history_7",
          originalMessageId: "msg_7",
          feishuMsgId: "fs_7",
          content: "今天买入北方华创 002371",
          messageAt: at,
          channelId: "ch_1",
          channelName: "one",
          kolNickname: null,
          signalContextVersion: 1,
          imagesJson: "[]",
        }];
      }
      return [];
    },
    signalClassification: {
      async createMany({ data }: { data: Array<Record<string, unknown>> }) {
        decisions = data;
        return { count: data.length };
      },
    },
  };

  const result = await classifySourceBatch({
    sourceTable: "Message",
    messageMaxId: "msg_9",
    historyMaxId: "history_9",
    snapshotAt: at,
    batchSize: 1,
    db: db as never,
  });

  assert.equal(result.nextCursor, "history_7");
  assert.equal(decisions[0]?.sourceTable, "Message");
  assert.equal(decisions[0]?.sourceId, "msg_7");
  assert.equal(decisions[0]?.messageId, "msg_7");
  assert.equal(decisions[0]?.originalMessageId, null);
});

test("context lookup runs once per channel with the channel bound as a constant", async () => {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  let decisions: Array<Record<string, unknown>> = [];
  const batchRows = [
    {
      id: "msg_1",
      originalMessageId: null,
      feishuMsgId: "fs_1",
      content: "first",
      messageAt: at,
      channelId: "ch_1",
      channelName: "one",
      signalContextVersion: 1,
      imagesJson: "[]",
    },
    {
      id: "msg_2",
      originalMessageId: null,
      feishuMsgId: "fs_2",
      content: "second",
      messageAt: at,
      channelId: "ch_2",
      channelName: "two",
      signalContextVersion: 1,
      imagesJson: "[]",
    },
    {
      id: "msg_3",
      originalMessageId: null,
      feishuMsgId: "fs_3",
      content: "third",
      messageAt: at,
      channelId: "ch_1",
      channelName: "one",
      signalContextVersion: 1,
      imagesJson: "[]",
    },
  ];
  const db = {
    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      statements.push({ sql: strings.join("?"), values });
      if (statements.length === 1) return batchRows;
      if (statements.length === 2) return [];
      // Context SQL binds sourceIds, logicalIds, and timestamps separately.
      // The source-id array is the first UNNEST argument, not necessarily
      // values[0], because this mock records every interpolation in order.
      const sourceIds = values.find((value) => Array.isArray(value) && typeof value[0] === "string") as string[];
      return sourceIds.map((sourceId) => ({ sourceId, context: `context:${sourceId}` }));
    },
    signalClassification: {
      async createMany({ data }: { data: Array<Record<string, unknown>> }) {
        decisions = data;
        return { count: data.length };
      },
    },
  };

  await classifySourceBatch({
    sourceTable: "Message",
    messageMaxId: "msg_9",
    snapshotAt: at,
    db: db as never,
  });

  assert.equal(statements.length, 4);
  const contextStatements = statements.slice(2);
  assert.deepEqual(
    contextStatements.map((statement) =>
      (statement.values.find((value) => Array.isArray(value)) as string[]).slice().sort()),
    [["msg_1", "msg_3"], ["msg_2"]],
  );
  for (const statement of contextStatements) {
    // The slow plan correlated target."channelId"; that prevents the history
    // index from being used. Each channel must instead be a literal parameter.
    assert.equal(/target\."channelId"/.test(statement.sql), false);
    assert.match(statement.sql, /message\."channelId" = \?/);
    assert.match(statement.sql, /history\."channelId" = \?/);
    assert.equal((statement.sql.match(/LIMIT 5/g) ?? []).length, 3);
    assert.ok(statement.values.includes("ch_1") || statement.values.includes("ch_2"));
  }
  assert.equal(decisions.length, 3);
  assert.equal(
    JSON.parse(String(decisions.find((decision) => decision.sourceId === "msg_3")?.contextJson)).precedingText,
    "context:msg_3",
  );
});
