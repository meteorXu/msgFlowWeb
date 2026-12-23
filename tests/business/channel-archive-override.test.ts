import assert from "node:assert/strict";
import test from "node:test";
import { applyIntradayOverrideOverlay } from "@/lib/channel-archive";
import type { IntradayResult } from "@/lib/intraday-signals";

const ARCHIVED: IntradayResult = {
  date: "2026-12-14",
  windowStart: "2026-12-14T01:25:00.000Z",
  windowEnd: "2026-12-14T07:00:00.000Z",
  isToday: false,
  totalSignals: 2,
  buyCount: 1,
  sellCount: 1,
  channels: [
    {
      channelId: "ch-a",
      name: "甲频道",
      icon: "A",
      total: 2,
      buys: [
        {
          id: "m-buy",
          channelId: "ch-a",
          content: "买入 600519",
          createdAt: "2026-12-14T02:00:00.000Z",
          timeLabel: "10:00",
          action: "buy",
          matched: ["买入"],
        },
      ],
      sells: [
        {
          id: "m-sell",
          channelId: "ch-a",
          content: "卖出 000001",
          createdAt: "2026-12-14T03:00:00.000Z",
          timeLabel: "11:00",
          action: "sell",
          matched: ["卖出"],
        },
      ],
    },
  ],
};

function row(id: string, channelId = "ch-b", name = "乙频道") {
  return {
    id,
    content: "低吸 300750",
    createdAt: new Date("2026-12-14T02:30:00.000Z"),
    channel: { id: channelId, name, kolNickname: null, icon: "B" },
    imagesList: [],
  };
}

test("a message judged to be a trade after the close joins the archived session", () => {
  const merged = applyIntradayOverrideOverlay(
    ARCHIVED,
    new Map([["m-new", "buy" as const]]),
    [row("m-new")],
  );

  assert.equal(merged.buyCount, 2);
  assert.equal(merged.sellCount, 1);
  assert.equal(merged.totalSignals, 3);
  const added = merged.channels.find((channel) => channel.channelId === "ch-b");
  assert.ok(added, "the channel of the added message is missing");
  assert.equal(added.buys.length, 1);
  assert.equal(added.buys[0].id, "m-new");
  assert.equal(added.buys[0].action, "buy");
  assert.equal(added.buys[0].timeLabel, "10:30");
});

test("a message that stopped being a trade leaves the archived session", () => {
  const merged = applyIntradayOverrideOverlay(
    ARCHIVED,
    new Map([["m-buy", "noise" as const]]),
    [{ ...row("m-buy", "ch-a", "甲频道") }],
  );

  assert.equal(merged.buyCount, 0);
  assert.equal(merged.totalSignals, 1);
  const channel = merged.channels.find((entry) => entry.channelId === "ch-a");
  assert.equal(channel?.buys.length, 0);
  assert.equal(merged.moved.length, 1);
  assert.equal(merged.moved[0].id, "m-buy");
  assert.equal(merged.moved[0].override, "noise");
});

test("an override that confirms the archived verdict keeps the entry", () => {
  const merged = applyIntradayOverrideOverlay(
    ARCHIVED,
    new Map([["m-buy", "buy" as const]]),
    [{ ...row("m-buy", "ch-a", "甲频道") }],
  );

  assert.equal(merged.buyCount, 1);
  assert.equal(merged.totalSignals, 2);
  assert.equal(merged.moved.length, 0);
});

test("a message judged as a plan never joins the archived trade list", () => {
  const merged = applyIntradayOverrideOverlay(
    ARCHIVED,
    new Map([["m-new", "plan" as const]]),
    [row("m-new")],
  );

  assert.equal(merged.totalSignals, 2);
  assert.equal(merged.channels.find((channel) => channel.channelId === "ch-b"), undefined);
});
