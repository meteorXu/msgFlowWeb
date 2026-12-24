import assert from "node:assert/strict";
import test from "node:test";
import { collectTradeLegs, paperLedgerDecisionKey, PARSER_VERSION, type PaperSourceMessage, type PaperRejectedIntent } from "@/lib/paper-trading";

type DecisionMap = Map<string, "buy" | "sell">;

function source(overrides: Partial<PaperSourceMessage> = {}): PaperSourceMessage {
  return {
    sourceTable: "Message",
    sourceId: "m1",
    messageId: "m1",
    originalMessageId: null,
    channelId: "ch_1",
    signalContextVersion: 1,
    channelName: "测试频道",
    kolNickname: null,
    content: "电科网安，我减半了",
    ocrTexts: [],
    signalAt: new Date("2026-12-21T03:01:00.000Z"),
    anchorSource: "ingested_at",
    anchorMissing: false,
    ...overrides,
  };
}

const SELL_ALL = (_p: { rows: readonly PaperSourceMessage[] }) =>
  Promise.resolve<DecisionMap>(new Map(_p.rows.map((row) => [
    paperLedgerDecisionKey({
      channelId: row.channelId,
      sourceTable: row.sourceTable,
      sourceId: row.sourceId,
      parserVersion: PARSER_VERSION,
      signalContextVersion: row.signalContextVersion,
    }),
    "sell" as const,
  ])));

function depsFor(rows: PaperSourceMessage[], onRejected?: (r: PaperRejectedIntent) => void) {
  return {
    loadActiveChannelIds: async () => ["ch_1"],
    loadMessages: async () => rows,
    resolveDecisions: SELL_ALL,
    ...(onRejected ? { onRejected } : {}),
  };
}

test("a 减半 text produces a sell leg with quantityRatio 0.5, not a full liquidation", async () => {
  const legs = await collectTradeLegs(
    { start: new Date("2026-12-20T00:00:00Z"), end: new Date("2026-12-23T00:00:00Z") },
    depsFor([source({ content: "电科网安，我减半了" })]),
  );
  const sell = legs.find((leg) => leg.action === "sell");
  assert.ok(sell, "expected a sell leg");
  assert.equal(sell.quantityRatio, 0.5, "减半 must carry a 0.5 ratio, not full");
  assert.notEqual(sell.quantityRatio, 1, "减半 must not be a full sell");
});

test("a 减三分之一 text produces quantityRatio 1/3", async () => {
  const legs = await collectTradeLegs(
    { start: new Date("2026-12-20T00:00:00Z"), end: new Date("2026-12-23T00:00:00Z") },
    depsFor([source({ content: "电科网安减三分之一" })]),
  );
  const sell = legs.find((leg) => leg.action === "sell");
  assert.ok(sell, "expected a sell leg");
  assert.ok(Math.abs((sell.quantityRatio ?? 0) - 1 / 3) < 1e-9, "减三分之一 must be 1/3");
});

test("a bare 清仓 text produces quantityRatio 1 (full)", async () => {
  const legs = await collectTradeLegs(
    { start: new Date("2026-12-20T00:00:00Z"), end: new Date("2026-12-23T00:00:00Z") },
    depsFor([source({ content: "电科网安清仓" })]),
  );
  const sell = legs.find((leg) => leg.action === "sell");
  assert.ok(sell, "expected a sell leg");
  assert.equal(sell.quantityRatio, 1, "清仓 must be a full sell");
});

test("inherited target recomputes the sell ratio from the current message", async () => {
  const rows = [
    source({ sourceId: "i1", messageId: "i1", content: "买入贵州茅台" }),
    source({
      sourceId: "i2",
      messageId: "i2",
      content: "减半",
      signalAt: new Date("2026-12-21T03:02:00.000Z"),
    }),
  ];
  const decisions = (_p: { rows: readonly PaperSourceMessage[] }) =>
    Promise.resolve<DecisionMap>(new Map(_p.rows.map((row) => [
      paperLedgerDecisionKey({
        channelId: row.channelId,
        sourceTable: row.sourceTable,
        sourceId: row.sourceId,
        parserVersion: PARSER_VERSION,
        signalContextVersion: row.signalContextVersion,
      }),
      row.sourceId === "i2" ? ("sell" as const) : ("buy" as const),
    ])));
  const legs = await collectTradeLegs(
    { start: new Date("2026-12-20T00:00:00Z"), end: new Date("2026-12-23T00:00:00Z") },
    {
      ...depsFor(rows),
      resolveDecisions: decisions,
    },
  );
  assert.equal(legs.length, 2);
  assert.equal(legs[1].code, "600519");
  assert.equal(legs[1].action, "sell");
  assert.equal(legs[1].quantityRatio, 0.5);
});

test("an add-back message produces a buy leg with quantityRatio 1/3", async () => {
  const rows = [
    source({ sourceId: "b1", messageId: "b1", content: "均线少量接回电科网安，大概早上卖出的三分之一" }),
  ];
  const decisions = (_p: { rows: readonly PaperSourceMessage[] }) =>
    Promise.resolve<DecisionMap>(new Map(_p.rows.map((row) => [
      paperLedgerDecisionKey({
        channelId: row.channelId,
        sourceTable: row.sourceTable,
        sourceId: row.sourceId,
        parserVersion: PARSER_VERSION,
        signalContextVersion: row.signalContextVersion,
      }),
      "buy" as const,
    ])));
  const legs = await collectTradeLegs(
    { start: new Date("2026-12-20T00:00:00Z"), end: new Date("2026-12-23T00:00:00Z") },
    { ...depsFor(rows), resolveDecisions: decisions },
  );
  const buy = legs.find((leg) => leg.action === "buy" && leg.code === "002268");
  assert.ok(buy, "expected 电科网安 buy leg");
  assert.ok(Math.abs((buy.quantityRatio ?? 0) - 1 / 3) < 1e-9, "接回三分之一 must carry 1/3");
  assert.equal(buy.targetNotionalRatio ?? null, null, "add-back must not use account notional sizing");
});
