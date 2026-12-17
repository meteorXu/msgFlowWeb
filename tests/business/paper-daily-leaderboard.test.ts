import assert from "node:assert/strict";
import test from "node:test";
import { buildPaperDailyLeaderboard } from "@/lib/paper-daily-leaderboard";

/**
 * The leaderboard of the simulation for one day: the channels that traded,
 * ranked by the profit of that day.
 */
const channelNames = new Map([
  ["ch-a", { name: "震哥", icon: null }],
  ["ch-b", { name: "苏三", icon: null }],
  ["ch-c", { name: "来去由心", icon: null }],
]);

test("only the channels that traded that day are on the board", () => {
  const board = buildPaperDailyLeaderboard({
    tradingDate: "2026-12-16",
    navRows: [
      { channelId: "ch-a", dayPnl: 100, cumPnl: 500, totalValue: 100100, positionCount: 1 },
      { channelId: "ch-b", dayPnl: 200, cumPnl: 900, totalValue: 100900, positionCount: 2 },
      // ch-c has a value of the account but did not trade that day.
      { channelId: "ch-c", dayPnl: 0, cumPnl: 100, totalValue: 100100, positionCount: 1 },
    ],
    previousMonthTotalValues: new Map([
      ["ch-a", 99000],
      ["ch-b", 101200],
    ]),
    tradeRows: [
      { channelId: "ch-a", side: "buy", count: 1 },
      { channelId: "ch-b", side: "sell", count: 2 },
    ],
    channelNames,
    limit: 20,
  });

  assert.equal(board.rows.length, 2);
  assert.deepEqual(board.rows.map((row) => row.channelId), ["ch-b", "ch-a"]);
  assert.equal(board.rows[0]?.rank, 1);
  assert.equal(board.rows[0]?.name, "苏三");
  assert.equal(board.rows[0]?.trades, 2);
  assert.equal(board.rows[0]?.sells, 2);
  assert.equal(board.rows[1]?.buys, 1);
  assert.equal(board.rows[1]?.monthPnl, 1100);
  assert.equal(board.rows[0]?.monthPnl, -300);
});

test("the previous month close defines month PnL, and cum PnL is the fallback", () => {
  const board = buildPaperDailyLeaderboard({
    tradingDate: "2026-12-16",
    navRows: [
      { channelId: "ch-a", dayPnl: 100, cumPnl: 250, totalValue: 100250, positionCount: 1 },
      { channelId: "ch-b", dayPnl: 100, cumPnl: 250, totalValue: 100250, positionCount: 1 },
    ],
    previousMonthTotalValues: new Map([["ch-a", 100000]]),
    tradeRows: [
      { channelId: "ch-a", side: "buy", count: 1 },
      { channelId: "ch-b", side: "buy", count: 1 },
    ],
    channelNames,
    limit: 20,
  });

  assert.equal(board.rows.find((row) => row.channelId === "ch-a")?.monthPnl, 250);
  assert.equal(board.rows.find((row) => row.channelId === "ch-b")?.monthPnl, 250);
});

test("the profit of the day decides the order, the cumulative profit breaks a tie", () => {
  const board = buildPaperDailyLeaderboard({
    tradingDate: "2026-12-16",
    navRows: [
      { channelId: "ch-a", dayPnl: 100, cumPnl: 100, totalValue: 100100, positionCount: 1 },
      { channelId: "ch-b", dayPnl: 100, cumPnl: 900, totalValue: 100900, positionCount: 1 },
    ],
    tradeRows: [
      { channelId: "ch-a", side: "buy", count: 1 },
      { channelId: "ch-b", side: "buy", count: 1 },
    ],
    channelNames,
    limit: 20,
  });

  assert.deepEqual(board.rows.map((row) => row.channelId), ["ch-b", "ch-a"]);
});

test("the board is cut, but it says how many channels traded", () => {
  const board = buildPaperDailyLeaderboard({
    tradingDate: "2026-12-16",
    navRows: [
      { channelId: "ch-a", dayPnl: 30, cumPnl: 30, totalValue: 100030, positionCount: 1 },
      { channelId: "ch-b", dayPnl: 20, cumPnl: 20, totalValue: 100020, positionCount: 1 },
      { channelId: "ch-c", dayPnl: 10, cumPnl: 10, totalValue: 100010, positionCount: 1 },
    ],
    tradeRows: [
      { channelId: "ch-a", side: "buy", count: 1 },
      { channelId: "ch-b", side: "buy", count: 1 },
      { channelId: "ch-c", side: "buy", count: 1 },
    ],
    channelNames,
    limit: 2,
  });

  assert.equal(board.rows.length, 2);
  assert.equal(board.totalChannels, 3);
});

test("a day without a trade has an empty board", () => {
  const board = buildPaperDailyLeaderboard({
    tradingDate: "2026-12-16",
    navRows: [],
    tradeRows: [],
    channelNames,
    limit: 20,
  });

  assert.deepEqual(board.rows, []);
  assert.equal(board.totalChannels, 0);
});
