import assert from "node:assert/strict";
import test from "node:test";

import { detectTradingSignals } from "@/lib/trading-signal";
import {
  INHERITED_TARGET_WINDOW_MS,
  collectTradeLegs,
  findInheritedTarget,
  type PaperSourceMessage,
} from "@/lib/paper-trading";

/**
 * A short message often has no subject of its own, and the rules read it
 * without the sentence before it.
 *
 * The channel 平凡之路 on 2026-12-16 is the textbook:
 *   14:50:26  东方海洋减仓，神经每次常山炸板海洋就跳水
 *   14:51:23  减三分之一
 * The second message has no stock in it: the subject is the message before.
 */
function signal(text: string) {
  const result = detectTradingSignals(text);
  return result ? result.action : null;
}

test("an action word followed by 的 is an attributive, not an action", () => {
  // 「早上加的」是定语（早上加的那些），真正的指令是 T 出去。
  assert.equal(signal("神州信息早上加的可以T 出去"), null);
  assert.equal(signal("昨天跌停抄的电科继续持有"), null);
});

test("a clause that says the speaker was only thinking about it is a plan", () => {
  // 「原本是想着」和动作之间隔着「等尾盘」，只看动作前面的窗口看不到它。
  assert.equal(signal("原本是想着等尾盘减点慧博，再去翘北明"), "plan");
  assert.equal(signal("我今天打算减仓北方华创"), "plan");
});

test("a choice between two actions is a question", () => {
  assert.equal(signal("常山跌停成交了60亿，这个位置是抄底还是割肉"), null);
});

function source(overrides: Partial<PaperSourceMessage> = {}): PaperSourceMessage {
  return {
    sourceTable: "Message",
    sourceId: "m1",
    messageId: "m1",
    originalMessageId: null,
    channelId: "ch_1",
    signalContextVersion: 1,
    channelName: "平凡之路",
    kolNickname: null,
    content: "买入贵州茅台",
    ocrTexts: [],
    signalAt: new Date("2026-12-16T06:50:26.000Z"),
    anchorSource: "ingested_at",
    anchorMissing: false,
    ...overrides,
  };
}

function depsFor(rows: PaperSourceMessage[]) {
  return {
    loadActiveChannelIds: async () => ["ch_1"],
    loadMessages: async () => rows,
    resolveDecisions: async () => new Map(),
  } as never;
}

test("an action without a target inherits the subject of the message before it", async () => {
  const rows = [
    source({
      sourceId: "m1",
      messageId: "m1",
      content: "东方海洋减仓，神经每次常山炸板海洋就跳水",
      signalAt: new Date("2026-12-16T06:50:26.000Z"),
      ledgerAction: "sell",
    }),
    source({
      sourceId: "m2",
      messageId: "m2",
      content: "减三分之一",
      signalAt: new Date("2026-12-16T06:51:23.000Z"),
      ledgerAction: "sell",
    }),
  ];

  const legs = await collectTradeLegs(
    { start: new Date("2026-12-16T00:00:00Z"), end: new Date("2026-12-17T00:00:00Z") },
    depsFor(rows),
  );

  assert.equal(legs.length, 2);
  const inherited = legs.find((leg) => leg.sourceId === "m2");
  assert.ok(inherited, "the second message has to produce a leg");
  assert.equal(inherited?.code, "002086");
  assert.equal(inherited?.action, "sell");
});

test("the inherited subject never brings its direction with it", async () => {
  // The previous message sold, this message buys: the direction belongs to the
  // message that carries the action.
  const rows = [
    source({
      sourceId: "m1",
      messageId: "m1",
      content: "东方海洋减仓",
      signalAt: new Date("2026-12-16T06:50:26.000Z"),
      ledgerAction: "sell",
    }),
    source({
      sourceId: "m2",
      messageId: "m2",
      content: "加三分之一",
      signalAt: new Date("2026-12-16T06:51:23.000Z"),
      ledgerAction: "buy",
    }),
  ];

  const legs = await collectTradeLegs(
    { start: new Date("2026-12-16T00:00:00Z"), end: new Date("2026-12-17T00:00:00Z") },
    depsFor(rows),
  );

  const inherited = legs.find((leg) => leg.sourceId === "m2");
  assert.equal(inherited?.code, "002086");
  assert.equal(inherited?.action, "buy");
});

test("the inherited subject needs a recent and unambiguous message before it", () => {
  const history = [
    {
      at: new Date("2026-12-16T06:50:26.000Z").getTime(),
      sourceId: "m1",
      intents: [{ code: "002086", name: "东方海洋", action: "sell" as const }],
    },
  ];
  const now = new Date("2026-12-16T06:51:23.000Z").getTime();

  assert.ok(findInheritedTarget(history, now));
  // Too old: the subject of a message an hour earlier is not the subject.
  assert.equal(findInheritedTarget(history, now + INHERITED_TARGET_WINDOW_MS + 1000), null);
  // Two targets in the previous message: no clear subject to inherit.
  assert.equal(
    findInheritedTarget(
      [
        {
          at: history[0]!.at,
          sourceId: "m1",
          intents: [
            { code: "002086", name: "东方海洋", action: "sell" as const },
            { code: "300956", name: "常山北明", action: "sell" as const },
          ],
        },
      ],
      now,
    ),
    null,
  );
});
