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

test("a channel is on the board when it traded today OR ever traded", () => {
  const board = buildPaperDailyLeaderboard({
    tradingDate: "2026-12-16",
    navRows: [
      { channelId: "ch-a", dayPnl: 100, cumPnl: 500, totalValue: 100100, positionCount: 1 },
      { channelId: "ch-b", dayPnl: 200, cumPnl: 900, totalValue: 100900, positionCount: 2 },
      // ch-c did not trade today, but it still holds a position, so it is on
      // the board too (its open positions mark to market and move its day P&L).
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
    // ch-c did not trade today, but it traded before, so it stays on the
    // board (its cumulative P&L still carries comparison value).
    everTradedChannelIds: new Set(["ch-a", "ch-b", "ch-c"]),
    channelNames,
    limit: 20,
  });

  assert.equal(board.rows.length, 3);
  assert.deepEqual(board.rows.map((row) => row.channelId), ["ch-b", "ch-a", "ch-c"]);
  assert.equal(board.rows[0]?.rank, 1);
  assert.equal(board.rows[0]?.trades, 2);
  assert.equal(board.rows[0]?.sells, 2);
  assert.equal(board.rows[1]?.buys, 1);
  assert.equal(board.rows[1]?.monthPnl, 1100);
  assert.equal(board.rows[0]?.monthPnl, -300);
  assert.equal(board.rows.find((row) => row.channelId === "ch-c")?.listedFor, "holding");
  assert.equal(board.rows.find((row) => row.channelId === "ch-a")?.listedFor, "trade");
  assert.equal(board.rows.find((row) => row.channelId === "ch-b")?.listedFor, "trade");
});

test("a channel that never traded stays off the board", () => {
  const board = buildPaperDailyLeaderboard({
    tradingDate: "2026-12-16",
    navRows: [
      { channelId: "ch-a", dayPnl: 0, cumPnl: 0, totalValue: 100000, positionCount: 0 },
    ],
    tradeRows: [],
    channelNames,
    limit: 20,
  });

  assert.equal(board.rows.length, 0);
  assert.equal(board.totalChannels, 0);
});

test("a channel that fully closed its book stays on the board", () => {
  const board = buildPaperDailyLeaderboard({
    tradingDate: "2026-12-22",
    navRows: [
      // ch-a fully closed today: flat (0 positions), no trade today, but it
      // traded before, so its cumulative P&L still earns it a row.
      { channelId: "ch-a", dayPnl: 50, cumPnl: 800, totalValue: 100800, positionCount: 0 },
      // ch-b never traded at all: flat, no trade, no history - dropped.
      { channelId: "ch-b", dayPnl: 0, cumPnl: 0, totalValue: 100000, positionCount: 0 },
    ],
    tradeRows: [],
    everTradedChannelIds: new Set(["ch-a"]),
    channelNames,
    limit: 20,
  });

  assert.deepEqual(board.rows.map((row) => row.channelId), ["ch-a"]);
  assert.equal(board.rows[0]?.listedFor, "history");
  assert.equal(board.rows[0]?.cumPnl, 800);
  assert.equal(board.totalChannels, 1);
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


test("carried-forward ever-traded channels keep holding and history rows with zero day PnL", () => {
  const board = buildPaperDailyLeaderboard({
    tradingDate: "2026-12-23",
    navRows: [
      // Today's real row wins over any carried duplicate.
      { channelId: "ch-a", dayPnl: 50, cumPnl: 500, totalValue: 100500, positionCount: 1 },
      // Carried row for a holding channel: day PnL is forced to zero, while
      // cumulative and month PnL remain available for comparison.
      { channelId: "ch-b", dayPnl: 999, cumPnl: 900, totalValue: 100900, positionCount: 2, carriedForward: true },
      // Carried row for a flat/closed channel.
      { channelId: "ch-c", dayPnl: -50, cumPnl: 100, totalValue: 100100, positionCount: 0, carriedForward: true },
    ],
    previousMonthTotalValues: new Map([
      ["ch-a", 99000],
      ["ch-b", 100000],
      ["ch-c", 100000],
    ]),
    tradeRows: [{ channelId: "ch-a", side: "buy", count: 1 }],
    everTradedChannelIds: new Set(["ch-a", "ch-b", "ch-c"]),
    channelNames,
    limit: 20,
  });

  const byId = new Map(board.rows.map((row) => [row.channelId, row]));
  assert.equal(byId.get("ch-a")?.dayPnl, 50);
  assert.equal(byId.get("ch-a")?.carriedForward, undefined);
  assert.equal(byId.get("ch-b")?.dayPnl, 0);
  assert.equal(byId.get("ch-b")?.listedFor, "holding");
  assert.equal(byId.get("ch-b")?.carriedForward, true);
  assert.equal(byId.get("ch-b")?.cumPnl, 900);
  assert.equal(byId.get("ch-b")?.monthPnl, 900);
  assert.equal(byId.get("ch-c")?.dayPnl, 0);
  assert.equal(byId.get("ch-c")?.listedFor, "history");
  assert.equal(byId.get("ch-c")?.carriedForward, true);
  assert.equal(board.totalChannels, 3);
});

test("a carried fallback is dropped when the channel never traded", () => {
  const board = buildPaperDailyLeaderboard({
    tradingDate: "2026-12-23",
    navRows: [
      { channelId: "ch-a", dayPnl: 10, cumPnl: 10, totalValue: 100010, positionCount: 0, carriedForward: true },
    ],
    tradeRows: [],
    everTradedChannelIds: new Set(),
    channelNames,
    limit: 20,
  });

  assert.equal(board.rows.length, 0);
  assert.equal(board.totalChannels, 0);
});
