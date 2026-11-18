import assert from "node:assert/strict";
import test from "node:test";
import { filterArchivedIntraday, filterArchivedPlan } from "@/lib/channel-archive";
import type { IntradayResult } from "@/lib/intraday-signals";
import type { PlanMessageResult } from "@/lib/plan-messages";

const PLAN_PAYLOAD: PlanMessageResult = {
  windowStart: "2026-11-12T07:00:00.000Z",
  windowEnd: "2026-11-13T01:00:00.000Z",
  total: 3,
  planCount: 2,
  reviewCount: 1,
  groups: [
    {
      channelId: "ch-a",
      name: "甲频道",
      icon: "甲",
      messages: [
        {
          id: "m1",
          channelId: "ch-a",
          channelName: "甲频道",
          channelIcon: "甲",
          content: "明日低吸 600519",
          createdAt: "2026-11-12T14:00:00.000Z",
          kind: "plan",
          matched: ["低吸"],
          hasImage: false,
        },
        {
          id: "m2",
          channelId: "ch-a",
          channelName: "甲频道",
          channelIcon: "甲",
          content: "今天复盘",
          createdAt: "2026-11-12T15:00:00.000Z",
          kind: "review",
          matched: [],
          hasImage: false,
        },
      ],
    },
    {
      channelId: "ch-b",
      name: "乙频道",
      icon: "乙",
      messages: [
        {
          id: "m3",
          channelId: "ch-b",
          channelName: "乙频道",
          channelIcon: "乙",
          content: "明日计划",
          createdAt: "2026-11-12T16:00:00.000Z",
          kind: "plan",
          matched: [],
          hasImage: false,
        },
      ],
    },
  ],
};

const INTRADAY_PAYLOAD: IntradayResult = {
  date: "2026-11-13",
  windowStart: "2026-11-13T01:00:00.000Z",
  windowEnd: "2026-11-13T07:00:00.000Z",
  isToday: false,
  totalSignals: 3,
  buyCount: 2,
  sellCount: 1,
  channels: [
    {
      channelId: "ch-a",
      name: "甲频道",
      icon: "甲",
      total: 2,
      buys: [
        {
          id: "s1",
          channelId: "ch-a",
          content: "买入 600519",
          createdAt: "2026-11-13T02:00:00.000Z",
          timeLabel: "10:00",
          action: "buy",
          matched: ["买入"],
        },
      ],
      sells: [
        {
          id: "s2",
          channelId: "ch-a",
          content: "卖出 000001",
          createdAt: "2026-11-13T03:00:00.000Z",
          timeLabel: "11:00",
          action: "sell",
          matched: ["卖出"],
        },
      ],
    },
    {
      channelId: "ch-b",
      name: "乙频道",
      icon: "乙",
      total: 1,
      buys: [
        {
          id: "s3",
          channelId: "ch-b",
          content: "买了点",
          createdAt: "2026-11-13T04:00:00.000Z",
          timeLabel: "12:00",
          action: "buy",
          matched: ["买了"],
        },
      ],
      sells: [],
    },
  ],
};

test("归档按订阅过滤：没订阅的频道不出现", () => {
  const filtered = filterArchivedPlan(PLAN_PAYLOAD, ["ch-a"]);
  assert.equal(filtered.groups.length, 1);
  assert.equal(filtered.groups[0].channelId, "ch-a");
  assert.equal(filtered.groups[0].messages.length, 2);
});

test("归档按订阅过滤后，计数要跟着重算", () => {
  const filtered = filterArchivedPlan(PLAN_PAYLOAD, ["ch-a"]);
  assert.equal(filtered.total, 2);
  assert.equal(filtered.planCount, 1);
  assert.equal(filtered.reviewCount, 1);
});

test("归档按订阅过滤：盘中信号同样只看订阅的频道", () => {
  const filtered = filterArchivedIntraday(INTRADAY_PAYLOAD, ["ch-a"]);
  assert.equal(filtered.channels.length, 1);
  assert.equal(filtered.channels[0].channelId, "ch-a");
  assert.equal(filtered.buyCount, 1);
  assert.equal(filtered.sellCount, 1);
  assert.equal(filtered.totalSignals, 2);
});

test("归档不过滤时原样返回（内部用）", () => {
  assert.equal(filterArchivedPlan(PLAN_PAYLOAD, null).groups.length, 2);
  assert.equal(filterArchivedIntraday(INTRADAY_PAYLOAD, null).channels.length, 2);
});

test("订阅里没有的频道会被全部滤掉", () => {
  const filtered = filterArchivedPlan(PLAN_PAYLOAD, ["ch-z"]);
  assert.equal(filtered.groups.length, 0);
  assert.equal(filtered.total, 0);
});
