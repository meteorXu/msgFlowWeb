import assert from "node:assert/strict";
import test from "node:test";
import {
  filterArchivedIntraday,
  filterArchivedPlan,
  isArchiveLedgerTrustworthy,
} from "@/lib/channel-archive";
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

test("归档读出来时汇总整个拿掉（汇总是全局的，不能漏给别的订阅）", () => {
  // 归档载荷里带着那一场的 LLM 汇总（每频道一份）——
  // 它没有按订阅过滤，留在载荷里就等于把别人买的频道的要点发出去。
  const payload = {
    ...INTRADAY_PAYLOAD,
    digest: {
      updatedAt: "2026-11-18T06:14:02.000Z",
      headline: "整体基调",
      channels: {
        "别人的频道": { channel: "别人的频道", summary: "x", points: ["要点"], confirmedIds: [], noiseIds: [], model: "m", updatedAt: "2026-11-18T06:14:02.000Z" },
      },
    },
  } as unknown as Parameters<typeof filterArchivedIntraday>[0];

  const filtered = filterArchivedIntraday(payload, ["ch-a"]);
  assert.equal((filtered as unknown as Record<string, unknown>).digest, undefined);

  // 不限范围时也不能带出去 —— 归档是全局的，汇总要走单独的读法
  const unfiltered = filterArchivedIntraday(payload, null);
  assert.equal((unfiltered as unknown as Record<string, unknown>).digest, undefined);
});

test("归档门禁拒绝不完整或未就绪的账本", () => {
  const base = {
    ledgerComplete: true,
    ledgerReady: true,
    ledgerActiveChannelCount: 96,
    ledgerCompletedChannelCount: 96,
    ledgerCoverageChecked: true,
    ledgerSourceCount: 100,
    ledgerClassifiedCount: 100,
    ledgerPendingTaskCount: 0,
    ledgerFailedTaskCount: 0,
  };
  assert.equal(isArchiveLedgerTrustworthy(base), true);
  assert.equal(isArchiveLedgerTrustworthy({ ...base, ledgerComplete: false }), false);
  assert.equal(isArchiveLedgerTrustworthy({ ...base, ledgerReady: false }), false);
  assert.equal(isArchiveLedgerTrustworthy({ ...base, ledgerActiveChannelCount: 0 }), false);
  assert.equal(
    isArchiveLedgerTrustworthy({ ...base, ledgerCompletedChannelCount: 95 }),
    false,
  );
  assert.equal(isArchiveLedgerTrustworthy({ ...base, ledgerPendingTaskCount: 1 }), false);
  assert.equal(isArchiveLedgerTrustworthy({ ...base, ledgerFailedTaskCount: 1 }), false);
  assert.equal(isArchiveLedgerTrustworthy({ ...base, ledgerClassifiedCount: 99 }), false);
});

test("完整账本的真实零信号可以归档", () => {
  assert.equal(
    isArchiveLedgerTrustworthy({
      ledgerComplete: true,
      ledgerReady: true,
      ledgerActiveChannelCount: 1,
      ledgerCompletedChannelCount: 1,
      ledgerCoverageChecked: true,
      ledgerSourceCount: 0,
      ledgerClassifiedCount: 0,
      ledgerPendingTaskCount: 0,
      ledgerFailedTaskCount: 0,
    }),
    true,
  );
});

test("旧归档载荷缺少账本元数据时不能通过归档门禁", () => {
  assert.equal(isArchiveLedgerTrustworthy({}), false);
});

test("an archived session is not reported as today", () => {
  // The payload stores the flag of the moment it was written, so an archived
  // session would claim to be today forever and the page would label a
  // historical session as the current one.
  const payload = { ...INTRADAY_PAYLOAD, date: "2020-01-02", isToday: true } as never;
  const filtered = filterArchivedIntraday(payload, null);
  assert.equal(filtered.isToday, false);
});
