import assert from "node:assert/strict";
import test from "node:test";
import type { MovedIntradaySignal } from "@/lib/intraday-signals";
import { filterMovedIntradayMessages } from "@/lib/intraday-message-filter";

function message(overrides: Partial<MovedIntradaySignal> = {}): MovedIntradaySignal {
  return {
    id: "m-1",
    channelId: "ch-1",
    channelName: "财经安妮",
    content: "盘前观察：先看指数，再等确认",
    createdAt: "2026-12-18T01:30:00.000Z",
    timeLabel: "09:30",
    matched: ["盘前"],
    kind: "plan",
    ...overrides,
  };
}

test("moved filter keeps all rows when no keyword or restrictive filter is set", () => {
  const rows = [message(), message({ id: "m-2", channelName: "复盘哥" })];
  assert.deepEqual(filterMovedIntradayMessages(rows, {}), rows);
  assert.deepEqual(
    filterMovedIntradayMessages(rows, { keyword: "   " }),
    rows,
  );
});

test("moved filter matches channel name case-insensitively and trims keyword", () => {
  const rows = [
    message({ id: "m-1", channelName: "Alpha KOL" }),
    message({ id: "m-2", channelName: "财经安妮" }),
  ];
  assert.deepEqual(
    filterMovedIntradayMessages(rows, { keyword: "  alpha  " }).map((row) => row.id),
    ["m-1"],
  );
});

test("moved filter matches message content as well as channel name", () => {
  const rows = [
    message({ id: "m-1", content: "今天只看机器人板块的修复" }),
    message({ id: "m-2", content: "盘前观察" }),
  ];
  assert.deepEqual(
    filterMovedIntradayMessages(rows, { keyword: "机器人" }).map((row) => row.id),
    ["m-1"],
  );
});

test("moved filter empties the section for side and confirmed-only filters", () => {
  const rows = [message()];
  assert.deepEqual(filterMovedIntradayMessages(rows, { side: "buy" }), []);
  assert.deepEqual(filterMovedIntradayMessages(rows, { side: "sell" }), []);
  assert.deepEqual(filterMovedIntradayMessages(rows, { onlyConfirmed: true }), []);
});
