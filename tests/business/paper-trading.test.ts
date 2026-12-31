import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ORDER_NOTIONAL,
  INITIAL_CAPITAL,
  MIN_TRADES_FOR_RANKING,
  PAPER_ANCHOR_LOOKBACK_MS,
  PARSER_VERSION,
  analyzePaperActionIntents,
  analyzePaperIntents,
  buildLedger,
  collectTradeLegs,
  computeFee,
  isEtfCode,
  paperLedgerDecisionKey,
  paperLedgerLookbackStart,
  paperRejectionKey,
  paperSourceAnchor,
  pickLatestBarAtOrBefore,
  planFill,
  priceLimitRatio,
  roundLotShares,
  sliceIntents,
  scoreClosedTrades,
  type ClosedTrade,
  type LedgerEntry,
  type MinuteBar,
  type PaperTradeLeg,
  type PaperSourceMessage,
  type PaperRejectedIntent,
} from '@/lib/paper-trading';
import {
  PAPER_MARKET_SEMANTICS,
  PAPER_PERSIST_TRANSACTION_MAX_WAIT_MS,
  PAPER_PERSIST_TRANSACTION_TIMEOUT_MS,
  createMarketMemo,
  simulateChannelLegs,
  summarizePaperSignalAction,
  valuesMarketValue,
} from '@/lib/paper-desk';
import { QuoteSourceUnavailableError } from '@/lib/paper-market';
import { buildOverrideSourceHash } from '@/lib/signal-override-source';
import {
  SIGNAL_RULE_VERSION,
  findTradeActionHits,
  type TradingAction,
} from '@/lib/trading-signal';

type DecisionMap = Map<string, TradingAction | null>;

function bar(overrides: Partial<MinuteBar> = {}): MinuteBar {
  return {
    time: '2026-11-20 09:31',
    open: 100,
    high: 100.5,
    low: 99.5,
    close: 100,
    volume: 1000,
    ohlcComplete: true,
    ...overrides,
  };
}

test('configuration keeps the agreed fixed-capital rules', () => {
  assert.equal(INITIAL_CAPITAL, 2_000_000);
  assert.equal(ORDER_NOTIONAL, 100_000);
  assert.equal(MIN_TRADES_FOR_RANKING, 10);
});

test('paper persistence leaves enough budget for a full-history channel transaction', () => {
  assert.equal(PAPER_PERSIST_TRANSACTION_TIMEOUT_MS, 300_000);
  assert.equal(PAPER_PERSIST_TRANSACTION_MAX_WAIT_MS, 30_000);
});

test('fees use minimum commission and sell-side stamp duty', () => {
  assert.equal(computeFee('buy', 10_000), 5);
  assert.equal(computeFee('buy', 100_000), 30);
  assert.equal(computeFee('sell', 10_000), 15);
  assert.equal(computeFee('sell', 100_000), 130);
  assert.equal(computeFee('buy', 0), 0);
});

test('ETF codes are excluded before they can become paper-trading intents', () => {
  assert.equal(isEtfCode('510300'), true);
  assert.equal(isEtfCode('159915'), true);
  assert.equal(isEtfCode('588000'), true);
  assert.equal(isEtfCode('600519'), false);
  assert.deepEqual(sliceIntents('沪深300ETF 510300'), []);
});

test('target extraction keeps ordinary stocks and ETFs visible separately', () => {
  const analysis = analyzePaperIntents('买入贵州茅台和沪深300ETF 510300');
  assert.ok(analysis.executable.some((intent) => intent.code === '600519'));
  assert.ok(analysis.etfs.some((intent) => intent.code === '510300'));
});

test('action extraction treats 半路0.5 as a half-position buy of 先进数通', () => {
  const analysis = analyzePaperActionIntents(
    '我半路0.5的先进数通',
    null,
    null,
    'buy',
  );
  assert.deepEqual(analysis.executable, [
    { code: '300541', name: '先进数通', action: 'buy' },
  ]);
  assert.deepEqual(analysis.issues, []);
});

test('a standalone target line binds to the action in the next paragraph', () => {
  const analysis = analyzePaperActionIntents('二六三\n\n冲高取关nn', null, null, 'sell');
  assert.deepEqual(analysis.executable, [
    { code: '002467', name: '二六三', action: 'sell' },
  ]);
  assert.equal(
    analysis.issues.some((issue) => issue.code === '002467' && issue.reason === 'rejected_no_action'),
    false,
  );
});

test('the production 沪上皇 paragraph layout sells 二六三 without a redundant no-action rejection', () => {
  const text = '明公\n\n二六三\n\n冲高取关nn\n二六三 002467 通信';
  const analysis = analyzePaperActionIntents(text, null, null, 'sell');
  assert.deepEqual(analysis.executable, [
    { code: '002467', name: '二六三', action: 'sell' },
  ]);
  assert.equal(
    analysis.issues.some((issue) => issue.code === '002467' && issue.reason === 'rejected_no_action'),
    false,
  );
});

test('a standalone target does not bind an action from a distant paragraph', () => {
  const text = '二六三\n\n今天大盘表现一般\n\n很久以后才说冲高取关';
  const analysis = analyzePaperActionIntents(text, null, null, 'sell');
  assert.equal(analysis.executable.length, 0);
  assert.ok(
    analysis.issues.some((issue) => issue.code === '002467' && issue.reason === 'rejected_no_action'),
  );
});

test('paper action extraction resolves both shorthand targets in one sell clause', () => {
  const text = '\u76db\u5251 \u4e2d\u4eac\u6e05\u4e86\u8be6\u7ec6\u5fae\u4fe1pp93658';
  const analysis = analyzePaperActionIntents(text, null, null, 'sell');
  assert.deepEqual(analysis.executable, [
    { code: '603324', name: '\u76db\u5251\u79d1\u6280', action: 'sell' },
    { code: '002579', name: '\u4e2d\u4eac\u7535\u5b50', action: 'sell' },
  ]);
  assert.deepEqual(analysis.issues, []);
});

test('a ledger sell never executes a pure inverse buy parse', () => {
  const text = '平凡人（可私聊）\n\n惠博早上都加了\n\n等拉升下午减掉底仓\n\n\n\n明天再去翘常山';
  const analysis = analyzePaperActionIntents(text, '平凡之路', null, 'sell');
  assert.deepEqual(analysis.executable, []);
  assert.ok(
    analysis.issues.some(
      (issue) =>
        issue.code === '002554' &&
        issue.reason === 'rejected_no_action' &&
        issue.action === 'buy',
    ),
  );
});

test('a null ledger action never activates a parsed executable intent', () => {
  const analysis = analyzePaperActionIntents('买入贵州茅台', null, null, null);
  assert.deepEqual(analysis.executable, []);
  assert.deepEqual(analysis.issues, []);
});

test('mixed rebalance keeps both directions when the ledger direction is present', () => {
  const analysis = analyzePaperActionIntents('光洋撤了加慧博', null, null, 'sell');
  assert.deepEqual(analysis.executable, [
    { code: '002708', name: '光洋股份', action: 'sell' },
    { code: '301316', name: '慧博云通', action: 'buy' },
  ]);
  assert.deepEqual(analysis.issues, []);
});

test('paper binding separates adjacent actions and keeps each ratio local', () => {
  const cases: Array<[string, 'buy' | 'sell', Array<Record<string, unknown>>]> = [
    [
      '光洋撤了加慧博',
      'sell',
      [
        { code: '002708', name: '光洋股份', action: 'sell' },
        { code: '301316', name: '慧博云通', action: 'buy' },
      ],
    ],
    [
      '天创也撤了加荣联',
      'sell',
      [
        { code: '603608', name: '天创股份', action: 'sell' },
        { code: '002642', name: '荣联科技', action: 'buy' },
      ],
    ],
    [
      '盛合晶微进20%乐鑫不留',
      'buy',
      [
        { code: '688820', name: '盛合晶微', action: 'buy' },
        { code: '688018', name: '乐鑫科技', action: 'sell' },
      ],
    ],
    [
      '慧博减半，盛和走完',
      'sell',
      [
        { code: '301316', name: '慧博云通', action: 'sell', quantityRatio: 0.5 },
        { code: '600392', name: '盛和资源', action: 'sell' },
      ],
    ],
  ];
  for (const [text, action, expected] of cases) {
    const analysis = analyzePaperActionIntents(text, null, null, action);
    assert.deepEqual(analysis.executable, expected, text);
    assert.deepEqual(analysis.issues, [], text);
  }
});

test('paper-only sell verbs ignore portfolio wording and quoted reply tails', () => {
  const cases: Array<[string, string | null, string | null]> = [
    ['三未卖掉了', '688489', null],
    ['撤了绿盟', '300369', null],
    ['海能达撤了', '002583', null],
    ['思特奇拉升先撤', '300608', null],
    ['证通电子拉升撤了', '002197', null],
    ['新易盛不留', '300502', null],
    ['浙江荣泰不留', '603119', null],
  ];
  for (const [text, code] of cases) {
    const analysis = analyzePaperActionIntents(text, null, null, 'sell');
    assert.ok(
      analysis.executable.some((intent) => intent.code === code),
      text,
    );
  }

  const theme = analyzePaperActionIntents(
    '苏三: 我切了些机器人啊，三未卖掉了',
    null,
    null,
    'sell',
  );
  assert.deepEqual(
    theme.executable.map((intent) => intent.code),
    ['688489'],
  );
  assert.equal(
    analyzePaperActionIntents('机器人组合今天做T', null, null, 'buy').executable.length,
    0,
  );
  assert.equal(
    analyzePaperActionIntents('机器人基本上全清了', null, null, 'sell').executable.length,
    0,
  );

  const replyTail = analyzePaperActionIntents(
    '九阳股份，清仓nn\n-------- 回复@张三：北特科技可以买',
    null,
    null,
    'buy',
  );
  assert.equal(
    replyTail.executable.some((intent) => intent.name === '北特科技'),
    false,
  );
});

test('paper action extraction rejects multi-account chatter and keeps conditional plans out', () => {
  for (const text of [
    '这个账号买入贵州茅台',
    '另一个账号卖出贵州茅台',
    '其他账号买入贵州茅台',
    '小号买入贵州茅台',
    '别的账号卖出贵州茅台',
  ]) {
    const analysis = analyzePaperActionIntents(text, null, null, 'buy');
    assert.deepEqual(analysis.executable, [], text);
    assert.deepEqual(analysis.issues, [], text);
  }

  const conditional = analyzePaperActionIntents(
    '浙大网新，等跌到10元再低吸',
    null,
    null,
    'buy',
  );
  assert.deepEqual(conditional.executable, []);
  assert.ok(
    conditional.issues.some(
      (issue) => issue.code === '600797' && issue.reason === 'rejected_conditional',
    ),
  );
});

test('a conditional limit sell carries its limit percent; an unconditional sell does not', () => {
  const conditional = analyzePaperActionIntents(
    '德马科技开盘五个点我就卖了',
    null,
    null,
    'sell',
  );
  assert.deepEqual(conditional.executable, [
    { code: '688360', name: '德马科技', action: 'sell', limitPercentAbovePrevClose: 5 },
  ]);

  const unconditional = analyzePaperActionIntents('汇顶科技我开盘就卖了', null, null, 'sell');
  assert.deepEqual(unconditional.executable, [
    { code: '603160', name: '汇顶科技', action: 'sell', atOpen: true },
  ]);
});

test('each stock inherits only the action in its own clause', () => {
  const analysis = analyzePaperActionIntents(
    '买入贵州茅台，宁德时代等跌到10元再买入，中际旭创卖出',
    null,
    null,
    'buy',
  );
  assert.deepEqual(analysis.executable, [
    { code: '600519', name: '贵州茅台', action: 'buy' },
    { code: '300308', name: '中际旭创', action: 'sell' },
  ]);
  assert.deepEqual(analysis.issues, [
    { code: '300750', name: '宁德时代', reason: 'rejected_conditional', action: 'buy' },
  ]);
});

test('a stock in a separate clause never inherits the preceding trade action', () => {
  const analysis = analyzePaperActionIntents(
    '买入贵州茅台，宁德时代怎么看',
    null,
    null,
    'buy',
  );
  assert.deepEqual(analysis.executable, [
    { code: '600519', name: '贵州茅台', action: 'buy' },
  ]);
  assert.deepEqual(analysis.issues, [
    { code: '300750', name: '宁德时代', reason: 'rejected_no_action', action: 'buy' },
  ]);
});

test('conflicting executable directions in separate clauses keep both ordered legs', () => {
  const analysis = analyzePaperActionIntents(
    '买入贵州茅台，贵州茅台卖出',
    null,
    null,
    'buy',
  );
  assert.deepEqual(analysis.executable, [
    { code: '600519', name: '贵州茅台', action: 'buy' },
    { code: '600519', name: '贵州茅台', action: 'sell' },
  ]);
  assert.deepEqual(analysis.issues, []);
});

test('paper signal summaries preserve mixed-direction source messages', () => {
  assert.equal(summarizePaperSignalAction(['buy']), 'buy');
  assert.equal(summarizePaperSignalAction(['sell', 'sell']), 'sell');
  assert.equal(summarizePaperSignalAction(['buy', 'sell']), 'mixed');
});

test('normal mixed-direction prose is not mistaken for a broker menu', () => {
  const hits = findTradeActionHits('买入贵州茅台，中际旭创卖出');
  assert.deepEqual(hits.map((hit) => hit.action), ['buy', 'sell']);

  // The real screenshot guard remains in place when menu-control words are
  // present together with several menu labels.
  assert.deepEqual(
    findTradeActionHits('买入 卖出 撤单 持仓 查询 委托 贵州茅台'),
    [],
  );
});

test('KOL headers are not scanned as stock targets', () => {
  assert.deepEqual(sliceIntents('👑 全英格尔 11-25 11:06'), []);
});

test('channel KOL nickname is masked before paper target extraction', () => {
  // 频道名“财经安妮” + 昵称“全英格尔”，正文只有签名，不应识别出“格尔软件”。
  assert.deepEqual(sliceIntents('全英格尔 11-25 11:06', '财经安妮', '全英格尔'), []);
  // 未配置昵称时，频道名本身也不能被拆成股票名。
  assert.deepEqual(sliceIntents('星星奶爸 11-25 11:06', '星星奶爸', null), []);
  // 签名之后真正的标的仍要被识别。
  const intents = sliceIntents('全英格尔 11-26 11:13 买入北方华创 002371', '财经安妮', '全英格尔');
  assert.deepEqual(intents, [{ code: '002371', name: '北方华创' }]);
});

test('a KOL header plus a real target only records the target from the body', () => {
  const intents = sliceIntents(
    '👑 全英格尔 11-26 11:13\n卡莱特301391，没有的朋友也可以现价低吸哦，在我们持仓里在T',
  );
  assert.deepEqual(intents, [{ code: '301391', name: '卡莱特' }]);
});

test('quoted stock questions do not become the current KOL target', () => {
  const intents = sliceIntents(
    '👑 全英格尔 11-25 11:06\n可以每天做T，低了加，拉高卖\n\n引用 jrjy68578180：\n老师格尔软件可以低吸么',
  );
  assert.deepEqual(intents, []);
});

test('the production 全英格尔 message no longer trades 格尔软件 603232', () => {
  const intents = sliceIntents(
    '👑 全英格尔 11-25 11:06\n可以 每天做T,低了加，拉高卖，保持一定仓位即可\n\n引用 jrjy68578180：\n老师科创50etf逢低加仓么',
  );
  assert.deepEqual(intents, []);
});

test('a real stock in the KOL body is still recognized after header masking', () => {
  const intents = sliceIntents(
    '👑 全英格尔 11-29 10:12\n买入格尔软件603232，仓位一成',
  );
  assert.deepEqual(intents, [{ code: '603232', name: '格尔软件' }]);
});

test('target extraction keeps pinyin shorthand recall', () => {
  const intents = sliceIntents('中际xc继续拿着');
  assert.ok(intents.some((intent) => intent.code === '300308'));
});

test('target extraction keeps full-name recall', () => {
  const intents = sliceIntents('真视通继续拿着');
  assert.ok(intents.some((intent) => intent.code === '002771'));
});

test('publication time can never be substituted for a crawl anchor', () => {
  assert.deepEqual(paperSourceAnchor(null), {
    signalAt: null,
    anchorSource: null,
    anchorMissing: true,
  });
  const crawledAt = new Date('2026-11-20T01:31:00.000Z');
  assert.deepEqual(paperSourceAnchor(crawledAt), {
    signalAt: crawledAt,
    anchorSource: 'ingested_at',
    anchorMissing: false,
  });
});

test('classification lookback has a bounded left margin and exact anchor filtering', () => {
  const start = new Date('2026-11-20T00:00:00.000Z');
  const lookback = paperLedgerLookbackStart(start);
  assert.equal(start.getTime() - lookback.getTime(), PAPER_ANCHOR_LOOKBACK_MS);
});

test('market value uses the visible quote and falls back to average cost', () => {
  const positions = new Map([
    ['600519', { qty: 100, avgCost: 100 }],
    ['000001', { qty: 200, avgCost: 10 }],
  ]);
  const prices = new Map([['600519', 150]]);
  assert.equal(valuesMarketValue(positions, prices), 15_000 + 2_000);
  assert.equal(valuesMarketValue(new Map(), prices), 0);
});

test('market memo coalesces concurrent requests for the same quote', async () => {
  let calls = 0;
  const memo = createMarketMemo({
    bars: async () => [],
    prevClose: async () => 10,
    dailyClose: async () => 10,
    latestPrice: async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return 12;
    },
  });
  const values = await Promise.all([memo.latestPrice('600519'), memo.latestPrice('600519')]);
  assert.deepEqual(values, [12, 12]);
  assert.equal(calls, 1);
});

test('buy orders round to lots and sell orders allow an exact residual quantity', () => {
  assert.equal(roundLotShares('buy', 199), 100);
  assert.equal(roundLotShares('buy', 0), 0);
  assert.equal(roundLotShares('sell', 199), 199);
  assert.equal(roundLotShares('sell', -1), 0);
});

test('price limits follow board and ST rules and choose the latest observable bar at or before the signal', () => {
  assert.equal(priceLimitRatio('600519', '贵州茅台'), 0.1);
  assert.equal(priceLimitRatio('300308', '中际旭创'), 0.2);
  assert.equal(priceLimitRatio('688981', '中芯国际'), 0.2);
  assert.equal(priceLimitRatio('830799', '艾融软件'), 0.3);
  assert.equal(priceLimitRatio('600001', 'ST测试'), 0.05);
  const bars = [bar({ time: '2026-11-20 09:30' }), bar({ time: '2026-11-20 09:31' })];
  assert.equal(pickLatestBarAtOrBefore(bars, '2026-11-20 09:30')?.time, '2026-11-20 09:30');
  assert.equal(pickLatestBarAtOrBefore(bars, '2026-11-20 09:31')?.time, '2026-11-20 09:31');
  assert.equal(
    pickLatestBarAtOrBefore([bars[1]!, bars[0]!], '2026-11-20 09:30')?.time,
    '2026-11-20 09:30',
  );
  assert.equal(pickLatestBarAtOrBefore(bars, '2026-11-20 09:29'), null);
});

function entry(overrides: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    channelId: 'ch_1',
    code: '600519',
    name: '贵州茅台',
    side: 'buy',
    qty: 100,
    price: 100,
    fee: 5,
    at: new Date('2026-11-20T01:31:00.000Z'),
    ...overrides,
  };
}

test('planFill uses the observable execution price, applies the 30 percent cap, and rejects non-tradable bars', () => {
  const buy = planFill({
    side: 'buy',
    bar: bar({ open: 20, high: 20.5, low: 19.5 }),
    prevClose: 20,
    code: '600519',
    name: '贵州茅台',
    availableShares: 0,
    totalValue: 2_000_000,
  });
  assert.deepEqual(buy, { side: 'buy', qty: 5000, fillPrice: 20, fee: 30, status: 'filled' });

  const capped = planFill({
    side: 'buy',
    bar: bar({ open: 20, high: 20.5, low: 19.5 }),
    prevClose: 20,
    code: '600519',
    name: '贵州茅台',
    availableShares: 0,
    totalValue: 500_000,
  });
  assert.equal(capped.qty, 5000);
  assert.equal(capped.fillPrice, 20);

  const smallAccount = planFill({
    side: 'buy',
    bar: bar({ open: 20, high: 20.5, low: 19.5 }),
    prevClose: 20,
    code: '600519',
    name: '贵州茅台',
    availableShares: 0,
    totalValue: 333_333,
    availableCash: 50_000,
  });
  assert.equal(smallAccount.qty, 2400);
  assert.equal(smallAccount.status, 'filled');

  const suspended = planFill({
    side: 'buy',
    bar: bar({ volume: 0 }),
    prevClose: 100,
    code: '600519',
    name: '贵州茅台',
    availableShares: 0,
    totalValue: INITIAL_CAPITAL,
  });
  assert.equal(suspended.status, 'rejected_suspended');
  assert.equal(suspended.qty, 0);

  const noQuote = planFill({
    side: 'buy',
    bar: null,
    prevClose: 100,
    code: '600519',
    name: '贵州茅台',
    availableShares: 0,
    totalValue: INITIAL_CAPITAL,
  });
  assert.equal(noQuote.status, 'rejected_no_quote');
});

test('planFill rejects a sell without a position and fills only the supported position quantity', () => {
  const rejected = planFill({
    side: 'sell',
    bar: bar({ open: 100, high: 100.5, low: 99.5 }),
    prevClose: 100,
    code: '600519',
    name: '贵州茅台',
    availableShares: 0,
    totalValue: INITIAL_CAPITAL,
  });
  assert.equal(rejected.status, 'rejected_no_position');
  assert.equal(rejected.qty, 0);

  const filled = planFill({
    side: 'sell',
    bar: bar({ open: 100, high: 100.5, low: 99.5 }),
    prevClose: 100,
    code: '600519',
    name: '贵州茅台',
    availableShares: 150,
    totalValue: INITIAL_CAPITAL,
  });
  assert.equal(filled.status, 'filled');
  assert.equal(filled.qty, 150);
  assert.equal(filled.fee, 20);

  const sameDayOnly = planFill({
    side: 'sell',
    bar: bar({ open: 100, high: 100.5, low: 99.5 }),
    prevClose: 100,
    code: '600519',
    name: 'Test Stock',
    availableShares: 0,
    existingPositionShares: 200,
    totalValue: INITIAL_CAPITAL,
  });
  assert.equal(sameDayOnly.status, 'rejected_t_plus_one');
  assert.equal(sameDayOnly.qty, 0);

  const oldAndToday = planFill({
    side: 'sell',
    bar: bar({ open: 100, high: 100.5, low: 99.5 }),
    prevClose: 100,
    code: '600519',
    name: 'Test Stock',
    availableShares: 100,
    existingPositionShares: 300,
    totalValue: INITIAL_CAPITAL,
  });
  assert.equal(oldAndToday.status, 'filled');
  assert.equal(oldAndToday.qty, 100);
});

function closeTo(actual: number, expected: number, epsilon = 1e-9) {
  assert.ok(Math.abs(actual - expected) < epsilon, `expected ${expected}, received ${actual}`);
}

test('FIFO closes the oldest lots first and deducts proportional buy and sell fees', () => {
  const entries: LedgerEntry[] = [
    entry({ qty: 100, price: 100, fee: 5 }),
    entry({ qty: 100, price: 120, fee: 5, at: new Date('2026-11-20T02:31:00.000Z') }),
    entry({ side: 'sell', qty: 150, price: 130, fee: 8, at: new Date('2026-11-20T03:31:00.000Z') }),
  ];
  const result = buildLedger(entries);
  assert.equal(result.closed.length, 2);
  assert.equal(result.orphans.length, 0);
  assert.equal(result.closed[0]!.qty, 100);
  assert.equal(result.closed[0]!.entryAt.toISOString(), '2026-11-20T01:31:00.000Z');
  assert.equal(result.closed[0]!.exitAt.toISOString(), '2026-11-20T03:31:00.000Z');
  assert.equal(result.closed[0]!.grossPnl, 3000);
  closeTo(result.closed[0]!.buyFee, 5);
  closeTo(result.closed[0]!.sellFee, 8 * (100 / 150));
  closeTo(result.closed[0]!.pnl, 2989.6666666667);
  assert.equal(result.closed[1]!.qty, 50);
  assert.equal(result.closed[1]!.entryAt.toISOString(), '2026-11-20T02:31:00.000Z');
  assert.equal(result.closed[1]!.grossPnl, 500);
  closeTo(result.closed[1]!.buyFee, 2.5);
  closeTo(result.closed[1]!.sellFee, 8 * (50 / 150));
  closeTo(result.closed[1]!.pnl, 494.8333333333);
  const remaining = result.openLots.get('ch_1|600519');
  assert.ok(remaining);
  assert.equal(remaining!.length, 1);
  assert.equal(remaining![0]!.qty, 50);
  assert.equal(remaining![0]!.avgCost, 120);
});

test('orphan sells are separated, including an oversized sell residual', () => {
  const noPosition = buildLedger([
    entry({ side: 'sell', qty: 100, price: 110, fee: 12 }),
  ]);
  assert.equal(noPosition.closed.length, 0);
  assert.equal(noPosition.orphans.length, 1);
  assert.equal(noPosition.orphans[0]!.qty, 100);
  assert.equal(noPosition.orphans[0]!.fee, 12);

  const oversized = buildLedger([
    entry({ qty: 100, fee: 5 }),
    entry({ side: 'sell', qty: 150, price: 110, fee: 17, at: new Date('2026-11-20T03:31:00.000Z') }),
  ]);
  assert.equal(oversized.closed.length, 1);
  assert.equal(oversized.closed[0]!.qty, 100);
  assert.equal(oversized.orphans.length, 1);
  assert.equal(oversized.orphans[0]!.qty, 50);
  closeTo(oversized.orphans[0]!.fee, 17 * (50 / 150));
  closeTo(oversized.closed[0]!.sellFee, 17 * (100 / 150));
  assert.equal(oversized.openLots.get('ch_1|600519')?.length ?? 0, 0);
});

test('scorecard reports win rate and rankability only after ten closed trades', () => {
  const trades: ClosedTrade[] = Array.from({ length: 10 }, (_, index) => ({
    channelId: 'ch_1',
    code: '600519',
    name: '贵州茅台',
    qty: 100,
    entryPrice: 100,
    exitPrice: index < 6 ? 110 : 90,
    grossPnl: index < 6 ? 1000 : -1000,
    buyFee: 5,
    sellFee: index < 6 ? 15 : 15,
    pnl: index < 6 ? 980 : -1020,
    entryAt: new Date('2026-11-01T01:30:00.000Z'),
    exitAt: new Date('2026-11-02T01:30:00.000Z'),
  }));
  const score = scoreClosedTrades(trades);
  assert.equal(score.trades, 10);
  assert.equal(score.wins, 6);
  assert.equal(score.rankable, true);
  assert.equal(score.winRate, 0.6);
  assert.ok(score.profitFactor !== null && score.profitFactor > 0);
  assert.equal(score.totalPnl, 6 * 980 - 4 * 1020);

  const insufficient = scoreClosedTrades(trades.slice(0, 9));
  assert.equal(insufficient.rankable, false);
});

function source(overrides: Partial<PaperSourceMessage> = {}): PaperSourceMessage {
  return {
    sourceTable: 'Message',
    sourceId: 'm1',
    messageId: 'm1',
    originalMessageId: null,
    channelId: 'ch_1',
    signalContextVersion: 1,
    channelName: '测试频道',
    kolNickname: null,
    content: '买入贵州茅台',
    ocrTexts: [],
    signalAt: new Date('2026-11-20T01:31:00.000Z'),
    anchorSource: 'ingested_at',
    anchorMissing: false,
    ...overrides,
  };
}

// The classification ledger is the sole source of truth; tests inject a fake
// resolver so collectTradeLegs never touches the database.
const BUY_ALL = (_params: { rows: readonly PaperSourceMessage[] }) =>
  Promise.resolve<DecisionMap>(new Map(_params.rows.map((row) => [
    paperLedgerDecisionKey({
      channelId: row.channelId,
      sourceTable: row.sourceTable,
      sourceId: row.sourceId,
      parserVersion: PARSER_VERSION,
      signalContextVersion: row.signalContextVersion,
    }),
    'buy' as const,
  ])));

function depsFor(
  rows: PaperSourceMessage[],
  activeChannelIds = ['ch_1'],
  decisions?: (params: { rows: readonly PaperSourceMessage[]; ruleVersion: string }) => Promise<DecisionMap>,
  onRejected?: (rejection: PaperRejectedIntent) => void,
) {
  const calls: Array<{ start: Date; end: Date; channelIds: readonly string[] }> = [];
  return {
    calls,
    deps: {
      loadActiveChannelIds: async (channelIds?: readonly string[]) =>
        channelIds?.length ? activeChannelIds.filter((id) => channelIds.includes(id)) : activeChannelIds,
      loadMessages: async (params: { start: Date; end: Date; channelIds: readonly string[] }) => {
        calls.push(params);
        return rows.filter((row) => params.channelIds.includes(row.channelId));
      },
      resolveDecisions: decisions ?? BUY_ALL,
      ...(onRejected ? { onRejected } : {}),
    },
  };
}

test('collectTradeLegs reads live OCR and stamps the source ownership fields', async () => {
  const { deps } = depsFor([source({ ocrTexts: ['买入贵州茅台'] })]);
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.equal(legs.length, 1);
  assert.equal(legs[0]!.sourceTable, 'Message');
  assert.equal(legs[0]!.sourceId, 'm1');
  assert.equal(legs[0]!.messageId, 'm1');
  assert.equal(legs[0]!.originalMessageId, null);
  assert.equal(legs[0]!.action, 'buy');
  assert.equal(legs[0]!.code, '600519');
  assert.equal(legs[0]!.anchorSource, 'ingested_at');
});

test('collectTradeLegs keeps archived rows traceable to MessageHistory', async () => {
  const { deps } = depsFor([
    source({
      sourceTable: 'MessageHistory',
      sourceId: 'h1',
      messageId: null,
      originalMessageId: 'orig1',
    }),
  ]);
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.equal(legs.length, 1);
  assert.equal(legs[0]!.sourceTable, 'MessageHistory');
  assert.equal(legs[0]!.sourceId, 'h1');
  assert.equal(legs[0]!.messageId, null);
  assert.equal(legs[0]!.originalMessageId, 'orig1');
});

test('collectTradeLegs counts one logical message once when live and archived copies both arrive', async () => {
  const { deps } = depsFor([
    source({ sourceTable: 'Message', sourceId: 'm1', messageId: 'm1' }),
    source({ sourceTable: 'MessageHistory', sourceId: 'h1', messageId: null, originalMessageId: 'm1' }),
  ]);
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.equal(legs.length, 1);
  assert.equal(legs[0]!.sourceTable, 'Message');
});

test('collectTradeLegs ignores channels that are no longer active or were not requested', async () => {
  // ch_2 is not in the active set, so it must be dropped before any message load.
  const inactive = depsFor([source({ channelId: 'ch_2' })]);
  const none = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z'), channelIds: ['ch_2'] },
    inactive.deps,
  );
  assert.equal(none.length, 0);
  assert.equal(inactive.calls.length, 0);

  // An explicitly requested but inactive channel is filtered out before loading.
  const requested = depsFor([source({ channelId: 'ch_1' })], ['ch_1']);
  const filtered = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z'), channelIds: ['ch_2'] },
    requested.deps,
  );
  assert.equal(filtered.length, 0);
  assert.equal(requested.calls.length, 0);
});

test('collectTradeLegs parser version tracks the shared signal rule version', async () => {
  assert.equal(PARSER_VERSION, SIGNAL_RULE_VERSION);
  const { deps } = depsFor([source()]);
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.equal(legs[0]!.parserVersion, SIGNAL_RULE_VERSION);
});

test('collectTradeLegs trades only what the ledger says, and an override can veto it', async () => {
  const rows = [
    source({ sourceId: 'a1', messageId: 'a1', content: '买入贵州茅台' }),
    source({ sourceId: 'a2', messageId: 'a2', content: '买入宁德时代' }),
    source({ sourceId: 'a3', messageId: 'a3', content: '买入中际旭创' }),
  ];
  // Ledger says: a1 buy, a2 sell, a3 buy. The operator overrode a2 to noise.
  const { deps } = depsFor(rows, ['ch_1'], async (params) => {
    const map = new Map<string, 'buy' | 'sell' | null>();
    for (const row of params.rows) {
      const key = paperLedgerDecisionKey({
        channelId: row.channelId,
        sourceTable: row.sourceTable,
        sourceId: row.sourceId,
        parserVersion: PARSER_VERSION,
        signalContextVersion: row.signalContextVersion,
      });
      if (row.sourceId === 'a1') map.set(key, 'buy');
      else if (row.sourceId === 'a2') map.set(key, null);
      else map.set(key, 'buy');
    }
    return map;
  });
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.deepEqual(legs.map((leg) => leg.sourceId).sort(), ['a1', 'a3']);
  assert.ok(legs.every((leg) => leg.action === 'buy'));
});

test('collectTradeLegs never re-detects: a row the ledger calls watch produces no leg', async () => {
  const { deps } = depsFor([source({ content: '买入贵州茅台' })], ['ch_1'], async (params) =>
    new Map(params.rows.map((row) => [
      paperLedgerDecisionKey({
        channelId: row.channelId,
        sourceTable: row.sourceTable,
        sourceId: row.sourceId,
        parserVersion: PARSER_VERSION,
        signalContextVersion: row.signalContextVersion,
      }),
      'watch' as const,
    ])),
  );
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.equal(legs.length, 0);
});

test('a message without ingestedAt is rejected and never reaches the price engine', async () => {
  const rejections: PaperRejectedIntent[] = [];
  const { deps } = depsFor(
    [source({ signalAt: null, anchorSource: null, anchorMissing: true })],
    ['ch_1'],
    undefined,
    (rejection) => rejections.push(rejection),
  );
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.equal(legs.length, 0);
  assert.equal(rejections.length, 1);
  assert.equal(rejections[0]!.reason, 'rejected_no_anchor');
  assert.equal(rejections[0]!.code, '600519');
});

test('same-channel same-Beijing-day duplicate content produces one trade leg', async () => {
  const rows = [
    source({
      sourceId: 'same-day-a',
      messageId: 'same-day-a',
      content: '买入贵州茅台',
      signalAt: new Date('2026-12-02T01:30:00.000Z'),
    }),
    source({
      sourceId: 'same-day-b',
      messageId: 'same-day-b',
      content: '  买入贵州茅台  ',
      signalAt: new Date('2026-12-02T01:31:00.000Z'),
    }),
  ];
  const { deps } = depsFor(rows);
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-05T00:00:00Z') },
    deps,
  );
  assert.deepEqual(legs.map((leg) => leg.sourceId), ['same-day-a']);
});

test('identical content on different Beijing days is not deduped', async () => {
  const rows = [
    source({
      sourceId: 'day-one',
      messageId: 'day-one',
      content: '买入贵州茅台',
      signalAt: new Date('2026-12-01T17:30:00.000Z'), // 12-02 01:30 Beijing
    }),
    source({
      sourceId: 'day-two',
      messageId: 'day-two',
      content: '买入贵州茅台',
      signalAt: new Date('2026-12-02T17:30:00.000Z'), // 12-03 01:30 Beijing
    }),
  ];
  const { deps } = depsFor(rows);
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-05T00:00:00Z') },
    deps,
  );
  assert.deepEqual(legs.map((leg) => leg.sourceId), ['day-one', 'day-two']);
});

test('anchorless duplicate rows are each audited as rejected_no_anchor', async () => {
  const rejections: PaperRejectedIntent[] = [];
  const anchorless = { signalAt: null, anchorSource: null, anchorMissing: true } as const;
  const rows = [
    source({
      sourceId: 'no-anchor-1',
      messageId: 'no-anchor-1',
      content: '买入贵州茅台',
      ...anchorless,
    }),
    source({
      sourceId: 'no-anchor-2',
      messageId: 'no-anchor-2',
      content: '  买入贵州茅台  ',
      ...anchorless,
    }),
  ];
  const { deps } = depsFor(rows, ['ch_1'], undefined, (rejection) => rejections.push(rejection));
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.deepEqual(legs, []);
  assert.deepEqual(
    rejections.map((rejection) => [rejection.sourceId, rejection.reason]),
    [
      ['no-anchor-1', 'rejected_no_anchor'],
      ['no-anchor-2', 'rejected_no_anchor'],
    ],
  );
});

test('an inherited target never smuggles an anchorless row past the anchor gate', async () => {
  // Production shape (2026-12-17, 1118 rows): a backfill batch where every row
  // lacks ingestedAt. The first row names the stock, the next says only
  // 减仓, so the subject is inherited. The old fallback stamped `new Date()`
  // here and created a signal anchored at the replay instant.
  const rejections: PaperRejectedIntent[] = [];
  const anchorless = { signalAt: null, anchorSource: null, anchorMissing: true } as const;
  const rows = [
    source({ sourceId: 'a1', messageId: 'a1', content: '买入贵州茅台', ...anchorless }),
    source({ sourceId: 'a2', messageId: 'a2', content: '减仓', ...anchorless }),
  ];
  const { deps } = depsFor(rows, ['ch_1'], async (params) =>
    new Map(params.rows.map((row) => [
      paperLedgerDecisionKey({
        channelId: row.channelId,
        sourceTable: row.sourceTable,
        sourceId: row.sourceId,
        parserVersion: PARSER_VERSION,
        signalContextVersion: row.signalContextVersion,
      }),
      row.sourceId === 'a2' ? ('sell' as const) : ('buy' as const),
    ])),
  (rejection) => rejections.push(rejection));
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.deepEqual(legs, []);
  const reasons = rejections.map((rejection) => [rejection.sourceId, rejection.reason]);
  assert.deepEqual(reasons, [['a1', 'rejected_no_anchor'], ['a2', 'rejected_no_anchor']]);
  assert.equal(rejections[1]!.code, '600519');
});

test('an inherited target still trades when both rows carry a crawl anchor', async () => {
  const rows = [
    source({ sourceId: 'b1', messageId: 'b1', content: '买入贵州茅台' }),
    source({
      sourceId: 'b2',
      messageId: 'b2',
      content: '减仓',
      signalAt: new Date('2026-11-20T01:33:00.000Z'),
    }),
  ];
  const { deps } = depsFor(rows, ['ch_1'], async (params) =>
    new Map(params.rows.map((row) => [
      paperLedgerDecisionKey({
        channelId: row.channelId,
        sourceTable: row.sourceTable,
        sourceId: row.sourceId,
        parserVersion: PARSER_VERSION,
        signalContextVersion: row.signalContextVersion,
      }),
      row.sourceId === 'b2' ? ('sell' as const) : ('buy' as const),
    ])));
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.deepEqual(legs.map((leg) => [leg.sourceId, leg.code, leg.action]), [
    ['b1', '600519', 'buy'],
    ['b2', '600519', 'sell'],
  ]);
});

test('an approved message with no stock target is auditable instead of silent', async () => {
  const rejections: PaperRejectedIntent[] = [];
  const { deps } = depsFor(
    [source({ content: '买入' })],
    ['ch_1'],
    undefined,
    (rejection) => rejections.push(rejection),
  );
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.equal(legs.length, 0);
  assert.equal(rejections.length, 1);
  assert.equal(rejections[0]!.reason, 'rejected_no_target');
  assert.equal(rejections[0]!.code, null);
});

test('an approved message with an empty body is still audited', async () => {
  const rejections: PaperRejectedIntent[] = [];
  const { deps } = depsFor(
    [source({ content: '   ', ocrTexts: [] })],
    ['ch_1'],
    undefined,
    (rejection) => rejections.push(rejection),
  );
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.equal(legs.length, 0);
  assert.equal(rejections.length, 1);
  assert.equal(rejections[0]!.reason, 'rejected_no_target');
});

test('an ETF-only approved message is audited as unsupported, not traded', async () => {
  const rejections: PaperRejectedIntent[] = [];
  const { deps } = depsFor(
    [source({ content: '买入沪深300ETF 510300' })],
    ['ch_1'],
    undefined,
    (rejection) => rejections.push(rejection),
  );
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.equal(legs.length, 0);
  assert.equal(rejections.length, 1);
  assert.equal(rejections[0]!.reason, 'rejected_etf_only');
  assert.equal(rejections[0]!.code, '510300');
});

test('rejection identity is stable across replay', () => {
  const rejection: PaperRejectedIntent = {
    sourceTable: 'Message',
    sourceId: 'm1',
    messageId: 'm1',
    originalMessageId: null,
    channelId: 'ch_1',
    signalContextVersion: 1,
    action: 'buy',
    code: '600519',
    name: '贵州茅台',
    parserVersion: PARSER_VERSION,
    reason: 'rejected_no_anchor',
  };
  assert.equal(paperRejectionKey(rejection), paperRejectionKey({ ...rejection }));
  assert.equal(
    paperRejectionKey(rejection),
    `ch_1|Message|m1|${PARSER_VERSION}|1|buy|600519|rejected_no_anchor`,
  );
});

test("ledger decision identity includes channel, source and context", () => {
  const base = {
    channelId: "ch_1",
    sourceTable: "Message",
    sourceId: "shared",
    parserVersion: PARSER_VERSION,
    signalContextVersion: 1,
  };
  const original = paperLedgerDecisionKey(base);

  assert.equal(original, paperLedgerDecisionKey({ ...base }));
  assert.notEqual(original, paperLedgerDecisionKey({ ...base, channelId: "ch_2" }));
  assert.notEqual(original, paperLedgerDecisionKey({ ...base, signalContextVersion: 2 }));
  assert.notEqual(original, paperLedgerDecisionKey({ ...base, sourceTable: "MessageHistory" }));
  assert.notEqual(original, paperLedgerDecisionKey({ ...base, parserVersion: "next-rule" }));
});

test("collectTradeLegs keeps same source id isolated by channel", async () => {
  const rows = [
    source({ channelId: "ch_1", sourceId: "same", messageId: "same" }),
    source({ channelId: "ch_2", sourceId: "same", messageId: "same" }),
  ];
  const { deps } = depsFor(rows, ["ch_1", "ch_2"], async (params) => {
    const map: DecisionMap = new Map();
    for (const row of params.rows) {
      map.set(paperLedgerDecisionKey({
        channelId: row.channelId,
        sourceTable: row.sourceTable,
        sourceId: row.sourceId,
        parserVersion: PARSER_VERSION,
        signalContextVersion: row.signalContextVersion,
      }), row.channelId === "ch_1" ? "buy" : null);
    }
    return map;
  });

  const legs = await collectTradeLegs(
    { start: new Date("2026-11-01T00:00:00Z"), end: new Date("2026-12-01T00:00:00Z") },
    deps,
  );
  assert.equal(legs.length, 1);
  assert.equal(legs[0]!.channelId, "ch_1");
  assert.equal(legs[0]!.sourceId, "same");
});

test("collectTradeLegs keeps same source id isolated by signal context", async () => {
  const rows = [
    source({ channelId: "ch_1", sourceId: "same", messageId: "same", signalContextVersion: 1 }),
    source({ channelId: "ch_1", sourceId: "same", messageId: "same", signalContextVersion: 2 }),
  ];
  const { deps } = depsFor(rows, ["ch_1"], async (params) => {
    const map: DecisionMap = new Map();
    for (const row of params.rows) {
      map.set(paperLedgerDecisionKey({
        channelId: row.channelId,
        sourceTable: row.sourceTable,
        sourceId: row.sourceId,
        parserVersion: PARSER_VERSION,
        signalContextVersion: row.signalContextVersion,
      }), row.signalContextVersion === 2 ? "buy" : null);
    }
    return map;
  });

  const legs = await collectTradeLegs(
    { start: new Date("2026-11-01T00:00:00Z"), end: new Date("2026-12-01T00:00:00Z") },
    deps,
  );
  assert.equal(legs.length, 1);
  assert.equal(legs[0]!.signalContextVersion, 2);
});

test('collectTradeLegs uses a pre-resolved buy verdict without a second ledger query', async () => {
  const { deps } = depsFor(
    [source({ content: '\u4e70\u5165\u8d35\u5dde\u8305\u53f0', ledgerAction: 'buy' })],
    ['ch_1'],
    async () => {
      throw new Error('resolver must not run for pre-resolved rows');
    },
  );
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.equal(legs.length, 1);
  assert.equal(legs[0]!.action, 'buy');
});

test('collectTradeLegs honors a pre-resolved noise veto without consulting the ledger again', async () => {
  // The rule ledger called this row buy, but an operator marked it noise. The
  // loader records that combined verdict as null; it must not be resurrected by
  // the rule-only resolver.
  const { deps } = depsFor(
    [source({ content: '\u4e70\u5165\u8d35\u5dde\u8305\u53f0', ledgerAction: null })],
    ['ch_1'],
    async () => {
      throw new Error('resolver must not run for a vetoed row');
    },
  );
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.equal(legs.length, 0);
});

test('collectTradeLegs resolves only rows that lack a pre-resolved verdict', async () => {
  const rows = [
    source({ sourceId: 'pre', messageId: 'pre', content: '\u4e70\u5165\u8d35\u5dde\u8305\u53f0', ledgerAction: 'buy' }),
    source({ sourceId: 'legacy', messageId: 'legacy', content: '\u4e70\u5165\u5b81\u5fb7\u65f6\u4ee3' }),
  ];
  const { deps } = depsFor(rows, ['ch_1'], async (params) => {
    assert.deepEqual(params.rows.map((row) => row.sourceId), ['legacy']);
    return new Map(params.rows.map((row) => [
      paperLedgerDecisionKey({
        channelId: row.channelId,
        sourceTable: row.sourceTable,
        sourceId: row.sourceId,
        parserVersion: PARSER_VERSION,
        signalContextVersion: row.signalContextVersion,
      }),
      'buy' as const,
    ]));
  });
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.deepEqual(legs.map((leg) => leg.sourceId).sort(), ['legacy', 'pre']);
});

test('a limit price is a price, not a wall', () => {
  // 10% board, prevClose 20 => limitUp 22.00. The bar printed 22.00 with no
  // OHLC. The simulation answers "what did this KOL decide", not "is there a
  // counterparty on the board", so the order fills at the limit price.
  const atLimit = planFill({
    side: 'buy',
    bar: bar({ open: 22, high: 22, low: 22, close: 22, ohlcComplete: false }),
    prevClose: 20,
    code: '600519',
    name: '贵州茅台',
    availableShares: 0,
    totalValue: INITIAL_CAPITAL,
  });
  assert.equal(atLimit.status, 'filled');
  assert.ok(atLimit.qty > 0);
  assert.equal(atLimit.fillPrice, 22);

  // Below the band the same partial bar still fills: no lock is possible.
  const insideBand = planFill({
    side: 'buy',
    bar: bar({ open: 20.5, high: 20.5, low: 20.5, close: 20.5, ohlcComplete: false }),
    prevClose: 20,
    code: '600519',
    name: '贵州茅台',
    availableShares: 0,
    totalValue: INITIAL_CAPITAL,
  });
  assert.equal(insideBand.status, 'filled');

  // A fully measured bar at the upside limit with a low off the limit is a real
  // intraday reopen, so a buy is allowed.
  const reopened = planFill({
    side: 'buy',
    bar: bar({ open: 22, high: 22, low: 21.5, close: 22 }),
    prevClose: 20,
    code: '600519',
    name: '贵州茅台',
    availableShares: 0,
    totalValue: INITIAL_CAPITAL,
  });
  assert.equal(reopened.status, 'filled');
});

test('a total quote-source outage is rejected explicitly, not treated as a holiday', async () => {
  const unavailable = new QuoteSourceUnavailableError('all', 'all providers failed');
  const leg: PaperTradeLeg = {
    sourceTable: 'Message',
    sourceId: 'msg-quote-outage',
    messageId: 'msg-quote-outage',
    originalMessageId: null,
    channelId: 'ch-quote-outage',
    signalContextVersion: 1,
    signalAt: new Date('2026-12-02T01:35:00.000Z'),
    anchorSource: 'ingested_at',
    action: 'buy',
    code: '600519',
    name: 'Test Stock',
    parserVersion: PARSER_VERSION,
    anchorMissing: false,
  };
  const simulation = await simulateChannelLegs(
    'ch-quote-outage',
    [leg],
    {
      bars: async () => { throw unavailable; },
      prevClose: async () => 100,
      dailyClose: async () => 100,
      latestPrice: async () => 101,
    },
    {
      asOf: new Date('2026-12-02T02:00:00.000Z'),
      windowStart: new Date('2026-09-03T02:00:00.000Z'),
    },
  );

  assert.equal(simulation.orders.length, 1);
  assert.equal(simulation.orders[0]?.status, 'rejected_no_quote');
  assert.equal(simulation.orders[0]?.rejectReason, 'quote_source_unavailable');
  assert.equal(simulation.orders[0]?.qty, 0);
});

function paperLeg(overrides: Partial<PaperTradeLeg>): PaperTradeLeg {
  return {
    sourceTable: 'Message',
    sourceId: 'source-1',
    messageId: 'message-1',
    originalMessageId: null,
    channelId: 'paper-market-semantics',
    signalContextVersion: 1,
    signalAt: new Date('2026-12-02T01:30:00.000Z'),
    anchorSource: 'ingested_at',
    action: 'buy',
    code: '600519',
    name: 'Test Stock',
    parserVersion: PARSER_VERSION,
    anchorMissing: false,
    ...overrides,
  };
}

function strictOneMinuteBar(
  time: string,
  overrides: Partial<MinuteBar> = {},
): MinuteBar {
  return bar({
    time,
    quoteSource: 'tencent',
    barIntervalMinutes: 1,
    ...overrides,
  });
}

test('paper execution rejects five-minute or untagged bars instead of falling back', async () => {
  const leg = paperLeg({ sourceId: 'five-minute-signal' });
  const simulation = await simulateChannelLegs(
    leg.channelId,
    [leg],
    {
      bars: async () => [
        bar({
          time: '2026-12-02 09:31',
          quoteSource: 'tencent',
          barIntervalMinutes: 5,
        }),
      ],
      prevClose: async () => 100,
      dailyClose: async () => 100,
      latestPrice: async () => 100,
    },
    {
      asOf: new Date('2026-12-02T07:00:00.000Z'),
      windowStart: new Date('2026-12-02T00:00:00.000Z'),
    },
  );

  assert.equal(simulation.orders.length, 1);
  assert.equal(simulation.orders[0]?.status, 'rejected_unverifiable_market');
  assert.equal(simulation.orders[0]?.rejectReason, 'no_strict_one_minute_bar');
  assert.equal(simulation.orders[0]?.qty, 0);
  assert.equal(simulation.orders[0]?.quoteSource, null);
});

test('paper execution never invents a fill when no bar exists at or before the signal', async () => {
  const leg = paperLeg({ sourceId: 'missing-signal-minute-bar' });
  const simulation = await simulateChannelLegs(
    leg.channelId,
    [leg],
    {
      bars: async () => [strictOneMinuteBar('2026-12-02 09:31')],
      prevClose: async () => 100,
      dailyClose: async () => 100,
      latestPrice: async () => 100,
    },
    {
      asOf: new Date('2026-12-02T07:00:00.000Z'),
      windowStart: new Date('2026-12-02T00:00:00.000Z'),
    },
  );

  assert.equal(simulation.orders.length, 1);
  assert.equal(simulation.orders[0]?.status, 'rejected_unverifiable_market');
  assert.equal(simulation.orders[0]?.rejectReason, 'no_bar_at_signal');
  assert.equal(simulation.orders[0]?.fillPrice, null);
});

test('a historical replay falls back to the daily close when minute bars have rolled out of retention', async () => {
  const channelId = 'historical-close-fallback';
  const leg = paperLeg({
    channelId,
    sourceId: 'historical-buy',
    signalAt: new Date('2026-12-02T01:30:00.000Z'),
  });
  const simulation = await simulateChannelLegs(
    channelId,
    [leg],
    {
      bars: async () => [],
      prevClose: async () => 100,
      dailyClose: async () => 120,
      latestPrice: async () => 100,
    },
    {
      asOf: new Date('2026-12-26T07:00:00.000Z'),
      windowStart: new Date('2026-12-01T00:00:00.000Z'),
    },
  );

  const buy = simulation.orders[0]!;
  assert.equal(buy.status, 'filled');
  assert.equal(buy.fillPrice, 120);
  assert.equal(buy.quoteSource, 'eastmoney');
  assert.equal(buy.fillBarAt?.toISOString(), '2026-12-02T07:00:00.000Z');
});

test('the daily-close fallback never applies to a same-day signal', async () => {
  const channelId = 'same-day-no-fallback';
  const leg = paperLeg({
    channelId,
    sourceId: 'same-day-buy',
    signalAt: new Date('2026-12-02T01:30:00.000Z'),
  });
  const simulation = await simulateChannelLegs(
    channelId,
    [leg],
    {
      bars: async () => [],
      prevClose: async () => 100,
      dailyClose: async () => 120,
      latestPrice: async () => 100,
    },
    {
      asOf: new Date('2026-12-02T07:00:00.000Z'),
      windowStart: new Date('2026-12-01T00:00:00.000Z'),
    },
  );

  const buy = simulation.orders[0]!;
  assert.equal(buy.status, 'rejected_unverifiable_market');
  assert.equal(buy.rejectReason, 'empty_one_minute_bars');
  assert.equal(buy.fillPrice, null);
});

test('a historical signal still fills at the daily close when the minute-bar provider throws', async () => {
  const channelId = 'historical-close-fallback-error';
  const leg = paperLeg({
    channelId,
    sourceId: 'historical-buy-provider-error',
    signalAt: new Date('2026-12-02T01:30:00.000Z'),
  });
  const unavailable = new QuoteSourceUnavailableError('all', 'all providers failed');
  const simulation = await simulateChannelLegs(
    channelId,
    [leg],
    {
      bars: async () => {
        throw unavailable;
      },
      prevClose: async () => 100,
      dailyClose: async () => 118,
      latestPrice: async () => 100,
    },
    {
      asOf: new Date('2026-12-26T07:00:00.000Z'),
      windowStart: new Date('2026-12-01T00:00:00.000Z'),
    },
  );

  const buy = simulation.orders[0]!;
  assert.equal(buy.status, 'filled');
  assert.equal(buy.fillPrice, 118);
  assert.equal(buy.quoteSource, 'eastmoney');
});

test('paper execution uses the signal-minute bar open and records the signal and bar times separately', async () => {
  const channelId = 'paper-signal-minute';
  const leg = paperLeg({
    channelId,
    sourceId: 'signal-minute-buy',
    signalAt: new Date('2026-12-02T01:30:30.000Z'),
  });
  const simulation = await simulateChannelLegs(
    channelId,
    [leg],
    {
      bars: async () => [
        strictOneMinuteBar('2026-12-02 09:30', { open: 12, high: 12.5, low: 11.9 }),
        strictOneMinuteBar('2026-12-02 09:31', { open: 13, high: 13.5, low: 12.9 }),
      ],
      prevClose: async () => 12,
      dailyClose: async () => 12,
      latestPrice: async () => 12,
    },
    {
      asOf: new Date('2026-12-02T07:00:00.000Z'),
      windowStart: new Date('2026-12-02T00:00:00.000Z'),
    },
  );

  const buy = simulation.orders[0]!;
  assert.equal(buy.status, 'filled');
  assert.equal(buy.fillPrice, 12);
  assert.equal(buy.fillAt?.toISOString(), '2026-12-02T01:30:30.000Z');
  assert.equal(buy.fillBarAt?.toISOString(), '2026-12-02T01:30:00.000Z');
  assert.equal(buy.marketSemantics, PAPER_MARKET_SEMANTICS);
  assert.equal(buy.quoteSource, 'tencent');
  assert.equal(buy.barIntervalMinutes, 1);
});

test('a limit-down sell fills at the observable signal-minute bar, sealed or not', async () => {
  const channelId = 'paper-limit-down-reopen';
  const legs = [
    paperLeg({
      channelId,
      sourceId: 'limit-down-buy',
      code: '603324',
      name: '\u76db\u5251\u79d1\u6280',
      action: 'buy',
      signalAt: new Date('2026-12-02T01:30:00.000Z'),
    }),
    paperLeg({
      channelId,
      sourceId: 'limit-down-sell',
      code: '603324',
      name: '\u76db\u5251\u79d1\u6280',
      action: 'sell',
      signalAt: new Date('2026-12-03T01:48:00.000Z'),
    }),
  ];
  const bars = [
    strictOneMinuteBar('2026-12-02 09:30', {
      open: 39.1,
      high: 39.5,
      low: 39,
      close: 39.1,
    }),
    strictOneMinuteBar('2026-12-03 09:48', {
      open: 35.19,
      high: 35.19,
      low: 35.19,
      close: 35.19,
    }),
    strictOneMinuteBar('2026-12-03 10:19', {
      open: 35.19,
      high: 35.73,
      low: 35.19,
      close: 35.7,
    }),
  ];
  const simulation = await simulateChannelLegs(
    channelId,
    legs,
    {
      bars: async () => bars,
      prevClose: async () => 39.1,
      dailyClose: async () => 39.1,
      latestPrice: async () => 39.1,
    },
    {
      asOf: new Date('2026-12-03T07:00:00.000Z'),
      windowStart: new Date('2026-12-02T00:00:00.000Z'),
    },
  );

  const sell = simulation.orders[1]!;
  // The signal minute is observable at its open, so the sell fills immediately
  // at the selected bar instead of waiting for a later bar to close.
  assert.equal(sell.status, 'filled');
  assert.equal(sell.fillPrice, 35.19);
  assert.equal(sell.fillAt?.toISOString(), '2026-12-03T01:48:00.000Z');
  assert.equal(sell.fillBarAt?.toISOString(), '2026-12-03T01:48:00.000Z');
  assert.equal(simulation.positions.some((position) => position.code === '603324'), false);
});

test('a sealed limit-down sell fills at the limit price', async () => {
  const channelId = 'paper-limit-down-sealed';
  const legs = [
    paperLeg({
      channelId,
      sourceId: 'sealed-buy',
      code: '603324',
      name: '\u76db\u5251\u79d1\u6280',
      action: 'buy',
      signalAt: new Date('2026-12-02T01:30:00.000Z'),
    }),
    paperLeg({
      channelId,
      sourceId: 'sealed-sell',
      code: '603324',
      name: '\u76db\u5251\u79d1\u6280',
      action: 'sell',
      signalAt: new Date('2026-12-03T01:48:00.000Z'),
    }),
  ];
  const bars = [
    strictOneMinuteBar('2026-12-02 09:30', {
      open: 39.1,
      high: 39.5,
      low: 39,
      close: 39.1,
    }),
    strictOneMinuteBar('2026-12-03 09:48', {
      open: 35.19,
      high: 35.19,
      low: 35.19,
      close: 35.19,
    }),
    strictOneMinuteBar('2026-12-03 10:19', {
      open: 35.19,
      high: 35.19,
      low: 35.19,
      close: 35.19,
    }),
  ];
  const simulation = await simulateChannelLegs(
    channelId,
    legs,
    {
      bars: async () => bars,
      prevClose: async () => 39.1,
      dailyClose: async () => 39.1,
      latestPrice: async () => 39.1,
    },
    {
      asOf: new Date('2026-12-03T07:00:00.000Z'),
      windowStart: new Date('2026-12-02T00:00:00.000Z'),
    },
  );

  const sell = simulation.orders[1]!;
  // A locked board no longer defers the fill: the observable signal-minute
  // open is the execution price.
  assert.equal(sell.status, 'filled');
  assert.equal(sell.fillPrice, 35.19);
  assert.equal(sell.fillAt?.toISOString(), '2026-12-03T01:48:00.000Z');
  assert.equal(sell.fillBarAt?.toISOString(), '2026-12-03T01:48:00.000Z');
  assert.equal(sell.nextBarOpen, 35.19);
  assert.equal(simulation.positions.some((position) => position.code === '603324'), false);
});

test('same-day sells respect T+1 and a next-day sell consumes settled shares', async () => {
  const channelId = 'paper-t-plus-one';
  const legs: PaperTradeLeg[] = [
    paperLeg({
      channelId,
      sourceId: 'day-one-buy',
      action: 'buy',
      signalAt: new Date('2026-12-02T01:30:00.000Z'),
    }),
    paperLeg({
      channelId,
      sourceId: 'day-one-sell',
      action: 'sell',
      signalAt: new Date('2026-12-02T01:31:00.000Z'),
    }),
    paperLeg({
      channelId,
      sourceId: 'day-two-sell',
      action: 'sell',
      signalAt: new Date('2026-12-03T01:31:00.000Z'),
    }),
  ];
  const bars = [
    strictOneMinuteBar('2026-12-02 09:30'),
    strictOneMinuteBar('2026-12-02 09:31'),
    strictOneMinuteBar('2026-12-03 09:31'),
  ];
  const simulation = await simulateChannelLegs(
    channelId,
    legs,
    {
      bars: async () => bars,
      prevClose: async () => 100,
      dailyClose: async () => 100,
      latestPrice: async () => 100,
    },
    {
      asOf: new Date('2026-12-03T07:00:00.000Z'),
      windowStart: new Date('2026-12-02T00:00:00.000Z'),
    },
  );

  assert.deepEqual(
    simulation.orders.map((order) => [order.side, order.status, order.qty]),
    [
      ['buy', 'filled', 1000],
      ['sell', 'rejected_t_plus_one', 0],
      ['sell', 'filled', 1000],
    ],
  );

  const buy = simulation.orders[0]!;
  assert.equal(buy.quoteSource, 'tencent');
  assert.equal(buy.barIntervalMinutes, 1);
  assert.equal(buy.fillAt?.toISOString(), '2026-12-02T01:30:00.000Z');
  assert.equal(buy.fillBarAt?.toISOString(), '2026-12-02T01:30:00.000Z');
  assert.equal(buy.marketSemantics, PAPER_MARKET_SEMANTICS);
});

test('collectTradeLegs honors the unified eligibility layer and stamps provenance', async () => {
  const rows = [
    // A digest-noise row must never produce a leg.
    source({
      sourceId: 'n1',
      messageId: 'n1',
      eligibility: { executable: false, action: null, source: 'digest_rejected', reason: 'digest_noise' },
    }),
    // A human buy override on an unclassified row executes and proves itself.
    source({
      sourceId: 'o1',
      messageId: 'o1',
      content: '买入宁德时代',
      eligibility: { executable: true, action: 'buy', source: 'manual_override', reason: 'manual_override' },
    }),
  ];
  const { deps } = depsFor(rows, ['ch_1'], async () => new Map());
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.equal(legs.length, 1);
  assert.equal(legs[0]!.sourceId, 'o1');
  assert.equal(legs[0]!.eligibilitySource, 'manual_override');
  assert.equal(legs[0]!.eligibilityReason, 'manual_override');
});

test('an ineligible row does not poison the logical dedupe for a later eligible copy', async () => {
  const logicalId = 'shared-1';
  const rows = [
    // The archived copy is digest-noise...
    source({
      sourceTable: 'MessageHistory',
      sourceId: 'h1',
      messageId: null,
      originalMessageId: logicalId,
      signalAt: new Date('2026-11-20T01:31:00.000Z'),
      eligibility: { executable: false, action: null, source: 'digest_rejected', reason: 'digest_noise' },
    }),
    // ...the live copy of the same logical message is digest-confirmed and must still trade.
    source({
      sourceTable: 'Message',
      sourceId: logicalId,
      messageId: logicalId,
      signalAt: new Date('2026-11-20T01:31:30.000Z'),
      eligibility: { executable: true, action: 'buy', source: 'digest_confirmed', reason: 'digest_confirmed' },
    }),
  ];
  const { deps } = depsFor(rows, ['ch_1'], async () => new Map());
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.equal(legs.length, 1);
  assert.equal(legs[0]!.sourceTable, 'Message');
  assert.equal(legs[0]!.sourceId, logicalId);
});

test('an ineligible row does not lend its subject to the next message', async () => {
  const rows = [
    // Names the stock but is rejected: it must not enter recentTargets.
    source({
      sourceId: 'p1',
      messageId: 'p1',
      content: '买入贵州茅台',
      signalAt: new Date('2026-11-20T01:31:00.000Z'),
      eligibility: { executable: false, action: null, source: 'digest_rejected', reason: 'digest_unreviewed' },
    }),
    // A subject-less follow-up that would only trade via inheritance.
    source({
      sourceId: 'p2',
      messageId: 'p2',
      content: '再加点',
      signalAt: new Date('2026-11-20T01:33:00.000Z'),
      eligibility: { executable: true, action: 'buy', source: 'digest_confirmed', reason: 'digest_confirmed' },
    }),
  ];
  const rejections: PaperRejectedIntent[] = [];
  const { deps } = depsFor(rows, ['ch_1'], async () => new Map(), (rejection) => rejections.push(rejection));
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  // No eligible predecessor means no inherited target: the follow-up is
  // reported as target-less instead of trading the rejected row's stock.
  assert.equal(legs.length, 0);
  assert.ok(rejections.some((rejection) => rejection.reason === 'rejected_no_target'));
});

test('ambiguous 2-char alias never resolves by guess, but context full-name disambiguates', () => {
  // 常山 alone is shared by 常山北明(000158) and 常山药业(300255): no guess.
  const ambiguous = analyzePaperActionIntents('买入常山', null, null, 'buy');
  assert.deepEqual(ambiguous.executable, []);
  // The full name in the same message locks the alias to the unique candidate.
  const disambiguated = analyzePaperActionIntents(
    '买入常山，常山北明今天能拿吗',
    null,
    null,
    'buy',
  );
  assert.deepEqual(disambiguated.executable, [
    { code: '000158', name: '常山北明', action: 'buy' },
  ]);
});


test("ambiguous short-name sell keeps a bindable hint and its proportion", () => {
  const toT = analyzePaperActionIntents(
    "常山做T卖了三分之一",
    null,
    null,
    "sell",
  );
  assert.deepEqual(toT.executable, []);
  assert.deepEqual(toT.ambiguousTargets, [
    { hintText: "常山", action: "sell" },
  ]);

  const future = analyzePaperActionIntents(
    "常山等回落到10元再低吸",
    null,
    null,
    "buy",
  );
  assert.deepEqual(future.executable, []);
  assert.equal(future.ambiguousTargets?.length ?? 0, 0);
  assert.equal(future.executable.length, 0);

  const ratio = analyzePaperActionIntents(
    "常山继续减三分之一",
    null,
    null,
    "sell",
  );
  assert.deepEqual(ratio.executable, []);
  assert.deepEqual(ratio.ambiguousTargets, [
    { hintText: "常山", action: "sell", quantityRatio: 1 / 3 },
  ]);
});

test("a unique short name with an adjacent ratio stays executable", () => {
  const analysis = analyzePaperActionIntents(
    "绿盟减仓，减半",
    null,
    null,
    "sell",
  );
  assert.deepEqual(analysis.executable, [
    { code: "300369", name: "绿盟科技", action: "sell", quantityRatio: 0.5 },
  ]);
  assert.equal(analysis.ambiguousTargets?.length ?? 0, 0);
});

test("an ambiguous sell target blocks inheritance from the previous message", async () => {
  const rows = [
    source({ sourceId: "a1", messageId: "a1", content: "买入贵州茅台" }),
    source({
      sourceId: "a2",
      messageId: "a2",
      content: "常山继续减三分之一",
      signalAt: new Date("2026-11-20T01:33:00.000Z"),
    }),
    source({
      sourceId: "a3",
      messageId: "a3",
      content: "继续减",
      signalAt: new Date("2026-11-20T01:34:00.000Z"),
    }),
  ];
  const rejections: PaperRejectedIntent[] = [];
  const { deps } = depsFor(
    rows,
    ["ch_1"],
    async (params) =>
      new Map(
        params.rows.map((row) => [
          paperLedgerDecisionKey({
            channelId: row.channelId,
            sourceTable: row.sourceTable,
            sourceId: row.sourceId,
            parserVersion: PARSER_VERSION,
            signalContextVersion: row.signalContextVersion,
          }),
          row.sourceId === "a1" ? ("buy" as const) : ("sell" as const),
        ]),
      ),
    (rejection) => rejections.push(rejection),
  );
  const legs = await collectTradeLegs(
    { start: new Date("2026-11-01T00:00:00Z"), end: new Date("2026-12-01T00:00:00Z") },
    deps,
  );
  assert.deepEqual(
    legs.map((leg) => [leg.sourceId, leg.code, leg.action]),
    [["a1", "600519", "buy"]],
  );
  assert.equal(
    legs.some((leg) => leg.sourceId === "a3" && leg.code === "600519"),
    false,
  );
  assert.ok(
    rejections.some(
      (rejection) =>
        rejection.sourceId === "a2" &&
        rejection.reason === "rejected_no_target" &&
        rejection.hintText === "常山" &&
        rejection.quantityRatio === 1 / 3,
    ),
  );
});

test("collectTradeLegs emits an ambiguous target rejection with its ratio", async () => {
  const rows = [
    source({
      sourceId: "amb-ratio",
      messageId: "amb-ratio",
      content: "常山继续减三分之一",
    }),
  ];
  const rejections: PaperRejectedIntent[] = [];
  const { deps } = depsFor(
    rows,
    ["ch_1"],
    async (params) =>
      new Map(
        params.rows.map((row) => [
          paperLedgerDecisionKey({
            channelId: row.channelId,
            sourceTable: row.sourceTable,
            sourceId: row.sourceId,
            parserVersion: PARSER_VERSION,
            signalContextVersion: row.signalContextVersion,
          }),
          "sell" as const,
        ]),
      ),
    (rejection) => rejections.push(rejection),
  );
  const legs = await collectTradeLegs(
    { start: new Date("2026-11-01T00:00:00Z"), end: new Date("2026-12-01T00:00:00Z") },
    deps,
  );
  assert.deepEqual(legs, []);
  assert.ok(
    rejections.some(
      (rejection) =>
        rejection.reason === "rejected_no_target" &&
        rejection.hintText === "常山" &&
        rejection.quantityRatio === 1 / 3,
    ),
  );
});

test("executable legs and ambiguous targets can coexist in one message", () => {
  const analysis = analyzePaperActionIntents(
    "绿盟减半，常山继续减",
    null,
    null,
    "sell",
  );
  assert.deepEqual(analysis.executable, [
    { code: "300369", name: "绿盟科技", action: "sell", quantityRatio: 0.5 },
  ]);
  assert.deepEqual(analysis.ambiguousTargets, [
    { hintText: "常山", action: "sell" },
  ]);
});

test("a confirmed ambiguous target becomes an executable leg with server ratios", async () => {
  const content = "常山继续减三分之一";
  const hash = buildOverrideSourceHash({
    content,
    ocrTexts: [],
    channelName: source().channelName,
    kolNickname: null,
  });
  const rows = [
    source({
      sourceId: "ov-1",
      messageId: "ov-1",
      content,
      overrideTargets: {
        sourceHash: hash,
        targets: [
          {
            start: 0,
            end: 2,
            hintText: "常山",
            code: "300255",
            name: "常山药业",
            action: "sell",
            quantityRatio: 1 / 3,
          },
        ],
      },
    }),
  ];
  const rejections: PaperRejectedIntent[] = [];
  const { deps } = depsFor(
    rows,
    ["ch_1"],
    async (params) =>
      new Map(
        params.rows.map((row) => [
          paperLedgerDecisionKey({
            channelId: row.channelId,
            sourceTable: row.sourceTable,
            sourceId: row.sourceId,
            parserVersion: PARSER_VERSION,
            signalContextVersion: row.signalContextVersion,
          }),
          "sell" as const,
        ]),
      ),
    (rejection) => rejections.push(rejection),
  );
  const legs = await collectTradeLegs(
    { start: new Date("2026-11-01T00:00:00Z"), end: new Date("2026-12-01T00:00:00Z") },
    deps,
  );
  assert.deepEqual(
    legs.map((leg) => [leg.sourceId, leg.code, leg.name, leg.action, leg.quantityRatio]),
    [["ov-1", "300255", "常山药业", "sell", 1 / 3]],
  );
  assert.equal(
    rejections.some((rejection) => rejection.reason === "rejected_no_target"),
    false,
  );
});

test("a stale stored target never trades and keeps its rejection + warning", async () => {
  const content = "常山继续减三分之一";
  const hash = buildOverrideSourceHash({
    content,
    ocrTexts: [],
    channelName: source().channelName,
    kolNickname: null,
  });
  const rows = [
    source({
      sourceId: "ov-stale",
      messageId: "ov-stale",
      content,
      overrideTargets: {
        sourceHash: hash,
        // Same offsets, different hint: the text moved under the selection.
        targets: [
          {
            start: 0,
            end: 2,
            hintText: "常山北明",
            code: "000158",
            name: "常山北明",
            action: "sell",
          },
        ],
      },
    }),
  ];
  const rejections: PaperRejectedIntent[] = [];
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (message?: unknown) => {
    warnings.push(String(message));
  };
  try {
    const { deps } = depsFor(
      rows,
      ["ch_1"],
      async (params) =>
        new Map(
          params.rows.map((row) => [
            paperLedgerDecisionKey({
              channelId: row.channelId,
              sourceTable: row.sourceTable,
              sourceId: row.sourceId,
              parserVersion: PARSER_VERSION,
              signalContextVersion: row.signalContextVersion,
            }),
            "sell" as const,
          ]),
        ),
      (rejection) => rejections.push(rejection),
    );
    const legs = await collectTradeLegs(
      { start: new Date("2026-11-01T00:00:00Z"), end: new Date("2026-12-01T00:00:00Z") },
      deps,
    );
    assert.deepEqual(legs, []);
    assert.ok(rejections.some((rejection) => rejection.reason === "rejected_no_target"));
    assert.ok(warnings.some((line) => line.includes("[PAPER][override-target-stale]")));
  } finally {
    console.warn = originalWarn;
  }
});

test("editing the message invalidates a stored target even when offsets still match", async () => {
  const rows = [
    source({
      sourceId: "ov-hash",
      messageId: "ov-hash",
      content: "常山继续减三分之一",
      overrideTargets: {
        sourceHash: "stale-hash-from-an-older-text",
        targets: [
          {
            start: 0,
            end: 2,
            hintText: "常山",
            code: "000158",
            name: "常山北明",
            action: "sell",
          },
        ],
      },
    }),
  ];
  const rejections: PaperRejectedIntent[] = [];
  const { deps } = depsFor(
    rows,
    ["ch_1"],
    async (params) =>
      new Map(
        params.rows.map((row) => [
          paperLedgerDecisionKey({
            channelId: row.channelId,
            sourceTable: row.sourceTable,
            sourceId: row.sourceId,
            parserVersion: PARSER_VERSION,
            signalContextVersion: row.signalContextVersion,
          }),
          "sell" as const,
        ]),
      ),
    (rejection) => rejections.push(rejection),
  );
  const legs = await collectTradeLegs(
    { start: new Date("2026-11-01T00:00:00Z"), end: new Date("2026-12-01T00:00:00Z") },
    deps,
  );
  assert.deepEqual(legs, []);
  assert.ok(rejections.some((rejection) => rejection.reason === "rejected_no_target"));
});

test("two ambiguous occurrences each need a stored choice; a confirmed one suppresses only its own rejection", async () => {
  const content = "常山减半，常山再减一半";
  const hash = buildOverrideSourceHash({
    content,
    ocrTexts: [],
    channelName: source().channelName,
    kolNickname: null,
  });
  const rows = [
    source({
      sourceId: "ov-two",
      messageId: "ov-two",
      content,
      overrideTargets: {
        sourceHash: hash,
        targets: [
          {
            start: 0,
            end: 2,
            hintText: "常山",
            code: "000158",
            name: "常山北明",
            action: "sell",
            quantityRatio: 0.5,
          },
        ],
      },
    }),
  ];
  const rejections: PaperRejectedIntent[] = [];
  const { deps } = depsFor(
    rows,
    ["ch_1"],
    async (params) =>
      new Map(
        params.rows.map((row) => [
          paperLedgerDecisionKey({
            channelId: row.channelId,
            sourceTable: row.sourceTable,
            sourceId: row.sourceId,
            parserVersion: PARSER_VERSION,
            signalContextVersion: row.signalContextVersion,
          }),
          "sell" as const,
        ]),
      ),
    (rejection) => rejections.push(rejection),
  );
  const legs = await collectTradeLegs(
    { start: new Date("2026-11-01T00:00:00Z"), end: new Date("2026-12-01T00:00:00Z") },
    deps,
  );
  assert.deepEqual(
    legs.map((leg) => [leg.code, leg.quantityRatio]),
    [["000158", 0.5]],
  );
  assert.deepEqual(
    rejections
      .filter((rejection) => rejection.reason === "rejected_no_target")
      .map((rejection) => rejection.hintText),
    ["常山"],
  );
});

test("a confirmed buy target keeps its notional ratio and direction", async () => {
  const content = "常山买入一成";
  const hash = buildOverrideSourceHash({
    content,
    ocrTexts: [],
    channelName: source().channelName,
    kolNickname: null,
  });
  const rows = [
    source({
      sourceId: "ov-buy",
      messageId: "ov-buy",
      content,
      overrideTargets: {
        sourceHash: hash,
        targets: [
          {
            start: 0,
            end: 2,
            hintText: "常山",
            code: "000158",
            name: "常山北明",
            action: "buy",
            targetNotionalRatio: 0.1,
          },
        ],
      },
    }),
  ];
  const { deps } = depsFor(rows, ["ch_1"], async (params) =>
    new Map(
      params.rows.map((row) => [
        paperLedgerDecisionKey({
          channelId: row.channelId,
          sourceTable: row.sourceTable,
          sourceId: row.sourceId,
          parserVersion: PARSER_VERSION,
          signalContextVersion: row.signalContextVersion,
        }),
        "buy" as const,
      ]),
    ),
  );
  const legs = await collectTradeLegs(
    { start: new Date("2026-11-01T00:00:00Z"), end: new Date("2026-12-01T00:00:00Z") },
    deps,
  );
  assert.deepEqual(
    legs.map((leg) => [leg.code, leg.action, leg.targetNotionalRatio]),
    [["000158", "buy", 0.1]],
  );
});

test("a non-trade override ignores stored targets entirely", async () => {
  const content = "常山继续减三分之一";
  const rows = [
    source({
      sourceId: "ov-noise",
      messageId: "ov-noise",
      content,
      overrideTargets: {
        sourceHash: "whatever",
        targets: [
          {
            start: 0,
            end: 2,
            hintText: "常山",
            code: "000158",
            name: "常山北明",
            action: "sell",
          },
        ],
      },
    }),
  ];
  const rejections: PaperRejectedIntent[] = [];
  const { deps } = depsFor(
    rows,
    ["ch_1"],
    async (params) =>
      new Map(
        params.rows.map((row) => [
          paperLedgerDecisionKey({
            channelId: row.channelId,
            sourceTable: row.sourceTable,
            sourceId: row.sourceId,
            parserVersion: PARSER_VERSION,
            signalContextVersion: row.signalContextVersion,
          }),
          null,
        ]),
      ),
    (rejection) => rejections.push(rejection),
  );
  const legs = await collectTradeLegs(
    { start: new Date("2026-11-01T00:00:00Z"), end: new Date("2026-12-01T00:00:00Z") },
    deps,
  );
  assert.deepEqual(legs, []);
  assert.deepEqual(rejections, []);
});

test("structured stock-pool line yields an executable intent for the durable verdict", () => {
  const add = analyzePaperActionIntents(
    "股池更新\n无敌雷神\n五洲新春[603667]----2026-12-21 09:49----增持",
    "无敌雷神",
    null,
    "buy",
  );
  assert.equal(add.executable.length, 1);
  assert.equal(add.executable[0].code, "603667");
  assert.equal(add.executable[0].action, "buy");

  const remove = analyzePaperActionIntents(
    "股池更新\n无敌雷神\n光洋股份[002708]----2026-12-15 11:06----移除",
    "无敌雷神",
    null,
    "sell",
  );
  assert.equal(remove.executable.length, 1);
  assert.equal(remove.executable[0].code, "002708");
  assert.equal(remove.executable[0].action, "sell");

  // A verb that does not match the durable verdict must not force an intent.
  const mismatch = analyzePaperActionIntents(
    "股池更新\n无敌雷神\n五洲新春[603667]----2026-12-21 09:49----增持",
    "无敌雷神",
    null,
    "sell",
  );
  assert.equal(mismatch.executable.length, 0);
});


test("a hinted sell binds to a uniquely-held position (神州 -> 神州信息)", async () => {
  // Buy 神州信息 first so the account holds it, then a rejected_no_target
  // sell with the abbreviation 神州 must bind to it and sell at the
  // signal-minute bar open.
  const buy = paperLeg({
    sourceId: "buy-shenzhou",
    messageId: "buy-shenzhou",
    channelId: "ch-alias",
    action: "buy",
    code: "000555",
    name: "神州信息",
    signalAt: new Date("2026-12-02T01:30:00.000Z"),
  });
  const hintedReject = {
    sourceTable: "Message" as const,
    sourceId: "zz-reject-shenzhou",
    messageId: "zz-reject-shenzhou",
    originalMessageId: null,
    channelId: "ch-alias",
    signalContextVersion: 1,
    action: "sell" as const,
    code: null,
    name: null,
    parserVersion: PARSER_VERSION,
    reason: "rejected_no_target" as const,
    hintText: "神州",
    createdAt: new Date("2026-12-02T02:30:00.000Z"),
  };
  const provider = {
    bars: async () => [
      strictOneMinuteBar("2026-12-02 09:30", { open: 10, close: 10 }),
      strictOneMinuteBar("2026-12-02 10:30", { open: 12, close: 12 }),
    ],
    prevClose: async () => 10,
    dailyClose: async () => 10,
    latestPrice: async () => 12,
  };
  const simulation = await simulateChannelLegs("ch-alias", [buy], provider, {
    asOf: new Date("2026-12-02T08:00:00.000Z"),
    windowStart: new Date("2026-09-03T02:00:00.000Z"),
    rejections: [hintedReject],
  });

  const sell = simulation.orders.find(
    (order) => order.leg.action === "sell" && order.leg.code === "000555",
  );
  assert.ok(sell, "expected a hinted sell order for 神州信息");
  assert.equal(sell.leg.eligibilitySource, "position_alias");
  assert.equal(sell.leg.eligibilityReason, "hint:神州");
});

test("a hinted sell does not bind when multiple held stocks match the abbreviation", async () => {
  const hintedReject = {
    sourceTable: "Message" as const,
    sourceId: "zz-reject-ambig",
    messageId: "zz-reject-ambig",
    originalMessageId: null,
    channelId: "ch-ambig",
    signalContextVersion: 1,
    action: "sell" as const,
    code: null,
    name: null,
    parserVersion: PARSER_VERSION,
    reason: "rejected_no_target" as const,
    hintText: "神州",
    createdAt: new Date("2026-12-02T02:30:00.000Z"),
  };
  const provider = {
    bars: async () => [strictOneMinuteBar("2026-12-02 09:30", { open: 10, close: 10 })],
    prevClose: async () => 10,
    dailyClose: async () => 10,
    latestPrice: async () => 10,
  };
  // No legs at all: the account holds nothing, so the hinted sell must not fire.
  const simulation = await simulateChannelLegs("ch-ambig", [], provider, {
    asOf: new Date("2026-12-02T08:00:00.000Z"),
    windowStart: new Date("2026-09-03T02:00:00.000Z"),
    rejections: [hintedReject],
  });
  assert.equal(
    simulation.orders.filter((order) => order.leg.action === "sell").length,
    0,
    "a hinted sell with no uniquely-held position must not produce an order",
  );
});


test("a 减半 sell fills half the held shares, 清仓 fills all", () => {
  const half = planFill({
    side: "sell",
    bar: bar({ time: "2026-12-02 09:30", open: 10, close: 10, volume: 1000 }),
    prevClose: 10,
    code: "002467",
    name: "二六三",
    availableShares: 13400,
    existingPositionShares: 13400,
    totalValue: 100000,
    quantityRatio: 0.5,
  });
  assert.equal(half.status, "filled");
  assert.equal(half.qty, 6700);

  const full = planFill({
    side: "sell",
    bar: bar({ time: "2026-12-02 09:30", open: 10, close: 10, volume: 1000 }),
    prevClose: 10,
    code: "002467",
    name: "二六三",
    availableShares: 13400,
    existingPositionShares: 13400,
    totalValue: 100000,
    quantityRatio: 1,
  });
  assert.equal(full.qty, 13400);

  const third = planFill({
    side: "sell",
    bar: bar({ time: "2026-12-02 09:30", open: 10, close: 10, volume: 1000 }),
    prevClose: 10,
    code: "002467",
    name: "二六三",
    availableShares: 13400,
    existingPositionShares: 13400,
    totalValue: 100000,
    quantityRatio: 1 / 3,
  });
  // 13400 * 1/3 = 4466.67, floored to 4466 (sell lots are not 100-rounded).
  assert.equal(third.qty, 4466);
});

test("接回三分之一 uses the currently held shares, not a fixed notional", () => {
  const addBack = planFill({
    side: "buy",
    bar: bar({ time: "2026-12-21 14:16", open: 29.21, close: 29.21, volume: 1000 }),
    prevClose: 29.0,
    code: "002268",
    name: "电科网安",
    availableShares: 0,
    existingPositionShares: 2100,
    totalValue: 1000000,
    availableCash: 1000000,
    quantityRatio: 1 / 3,
  });
  assert.equal(addBack.status, "filled");
  assert.equal(addBack.qty, 700, "2100 * 1/3 = 700 shares");

  const half = planFill({
    side: "buy",
    bar: bar({ time: "2026-12-21 14:16", open: 10, close: 10, volume: 1000 }),
    prevClose: 10,
    code: "600519",
    name: "Test",
    availableShares: 0,
    existingPositionShares: 2100,
    totalValue: 1000000,
    availableCash: 1000000,
    quantityRatio: 0.5,
  });
  assert.equal(half.qty, 1000, "half is rounded down to board lots for a buy");
});

test("a 三成 buy sizes the order as 30% of account total value", () => {
  const plan = planFill({
    side: "buy",
    bar: bar({ time: "2026-12-02 09:30", open: 10, close: 10, volume: 1000 }),
    prevClose: 10,
    code: "600519",
    name: "Test",
    availableShares: 0,
    totalValue: 100000,
    availableCash: 100000,
    targetNotionalRatio: 0.3,
  });
  assert.equal(plan.status, "filled");
  // 30% of 100000 = 30000, /10 = 3000 shares, rounded to lots.
  assert.equal(plan.qty, 3000);
});

test('an empty-book close liquidates every held position in the ledger, keeping the three tables consistent', async () => {
  const channelId = 'empty-book-channel';
  // Day 1: buy 贵州茅台 (600519) and a second stock so the close must cover both.
  const buyA = paperLeg({
    channelId,
    sourceId: 'buy-a',
    action: 'buy',
    code: '600519',
    name: '贵州茅台',
    signalAt: new Date('2026-12-01T01:30:00.000Z'),
  });
  const buyB = paperLeg({
    channelId,
    sourceId: 'buy-b',
    action: 'buy',
    code: '000001',
    name: '平安银行',
    signalAt: new Date('2026-12-01T01:31:00.000Z'),
  });
  // Day 2: 持仓都取关 - an empty-book close marker leg (no code of its own).
  const emptyBook = paperLeg({
    channelId,
    sourceId: 'empty-book',
    action: 'sell',
    code: '',
    name: '',
    emptyBook: true,
    signalAt: new Date('2026-12-02T01:30:00.000Z'),
  });

  const day1Bars = [
    strictOneMinuteBar('2026-12-01 09:30', { open: 100, close: 100 }),
    strictOneMinuteBar('2026-12-01 09:31', { open: 100, close: 100 }),
  ];
  const day2Bars = [
    strictOneMinuteBar('2026-12-02 09:30', { open: 101, close: 101 }),
    strictOneMinuteBar('2026-12-02 09:31', { open: 101, close: 101 }),
  ];

  const simulation = await simulateChannelLegs(
    channelId,
    [buyA, buyB, emptyBook],
    {
      bars: async (_code, start) => (start === '2026-12-01' ? day1Bars : day2Bars),
      prevClose: async () => 100,
      dailyClose: async () => 100,
      latestPrice: async () => 100,
    },
    {
      asOf: new Date('2026-12-02T07:00:00.000Z'),
      windowStart: new Date('2026-12-01T00:00:00.000Z'),
    },
  );

  // Two buys filled, two empty-book sells filled (one per held code).
  const fills = simulation.orders.filter((order) => order.status === 'filled');
  assert.equal(fills.filter((order) => order.side === 'buy').length, 2);
  assert.equal(fills.filter((order) => order.side === 'sell').length, 2);

  // The position snapshot, the open lots and the NAV all agree: flat.
  assert.equal(simulation.positions.length, 0);
  assert.equal(simulation.openLots.length, 0);
  assert.equal(simulation.closed.length, 2);
});
test('collectTradeLegs turns a sell-verdict empty-book message into an empty-book leg, not a no-target rejection', async () => {
  const SELL_ALL = (_params: { rows: readonly PaperSourceMessage[] }) =>
    Promise.resolve<DecisionMap>(new Map(_params.rows.map((row) => [
      paperLedgerDecisionKey({
        channelId: row.channelId,
        sourceTable: row.sourceTable,
        sourceId: row.sourceId,
        parserVersion: PARSER_VERSION,
        signalContextVersion: row.signalContextVersion,
      }),
      'sell' as const,
    ])));
  const rejections: PaperRejectedIntent[] = [];
  const { deps } = depsFor(
    [source({ content: '持仓都取关58' })],
    ['ch_1'],
    SELL_ALL,
    (rejection) => rejections.push(rejection),
  );
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.equal(legs.length, 1);
  assert.equal(legs[0]!.action, 'sell');
  assert.equal(legs[0]!.emptyBook, true);
  assert.equal(legs[0]!.code, '');
  // It must not be reported as a no-target rejection - it is a real close.
  assert.equal(rejections.filter((rejection) => rejection.reason === 'rejected_no_target').length, 0);
});

test('collectTradeLegs does not treat a single-stock 取关 as an empty-book close', async () => {
  const SELL_ALL = (_params: { rows: readonly PaperSourceMessage[] }) =>
    Promise.resolve<DecisionMap>(new Map(_params.rows.map((row) => [
      paperLedgerDecisionKey({
        channelId: row.channelId,
        sourceTable: row.sourceTable,
        sourceId: row.sourceId,
        parserVersion: PARSER_VERSION,
        signalContextVersion: row.signalContextVersion,
      }),
      'sell' as const,
    ])));
  const { deps } = depsFor(
    [source({ content: '神州信息取关' })],
    ['ch_1'],
    SELL_ALL,
    () => {},
  );
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  // A single-stock 取关 is a plain sell, never an empty-book marker.
  assert.equal(legs.some((leg) => leg.emptyBook), false);
});
test('an empty-book close fills at the day close when the signal minute has no bar (off-hours message)', async () => {
  const channelId = 'empty-book-offhours';
  // Day 1: buy during trading hours.
  const buy = paperLeg({
    channelId,
    sourceId: 'buy-x',
    action: 'buy',
    code: '600519',
    name: '贵州茅台',
    signalAt: new Date('2026-12-01T01:30:00.000Z'),
  });
  // Day 2: 持仓都取关 at 01:33 (off-hours, no 1-minute bar at that minute).
  const emptyBook = paperLeg({
    channelId,
    sourceId: 'empty-x',
    action: 'sell',
    code: '',
    name: '',
    emptyBook: true,
    signalAt: new Date('2026-12-01T17:33:00.000Z'), // 2026-12-02 01:33 Beijing
  });

  const simulation = await simulateChannelLegs(
    channelId,
    [buy, emptyBook],
    {
      bars: async (_code, start) =>
        start === '2026-12-01'
          ? [strictOneMinuteBar('2026-12-01 09:30', { open: 100, close: 100 })]
          : [strictOneMinuteBar('2026-12-02 15:00', { open: 105, close: 105 })],
      prevClose: async () => 100,
      dailyClose: async () => 105,
      latestPrice: async () => 100,
    },
    {
      asOf: new Date('2026-12-02T07:00:00.000Z'),
      windowStart: new Date('2026-12-01T00:00:00.000Z'),
    },
  );

  const sell = simulation.orders.find((order) => order.side === 'sell');
  assert.equal(sell?.status, 'filled');
  assert.equal(sell?.fillPrice, 105); // the day close, not the signal-minute bar
  assert.equal(simulation.positions.length, 0);
  assert.equal(simulation.openLots.length, 0);
});

test('an empty-book close still uses the signal-minute price when a bar covers it', async () => {
  const channelId = 'empty-book-trading-hours';
  const buy = paperLeg({
    channelId,
    sourceId: 'buy-y',
    action: 'buy',
    code: '600519',
    name: '贵州茅台',
    signalAt: new Date('2026-12-01T01:30:00.000Z'),
  });
  // Empty-book the next day during trading hours: the 09:31 bar covers the
  // signal minute, and the buy from the prior day is settled (T+1 satisfied).
  const emptyBook = paperLeg({
    channelId,
    sourceId: 'empty-y',
    action: 'sell',
    code: '',
    name: '',
    emptyBook: true,
    signalAt: new Date('2026-12-02T01:31:00.000Z'),
  });

  const simulation = await simulateChannelLegs(
    channelId,
    [buy, emptyBook],
    {
      bars: async (_code, start) =>
        start === '2026-12-01'
          ? [strictOneMinuteBar('2026-12-01 09:30', { open: 100, close: 100 })]
          : [
              strictOneMinuteBar('2026-12-02 09:30', { open: 101, close: 101 }),
              strictOneMinuteBar('2026-12-02 09:31', { open: 102, close: 102 }),
            ],
      prevClose: async () => 100,
      dailyClose: async () => 105,
      latestPrice: async () => 100,
    },
    {
      asOf: new Date('2026-12-02T07:00:00.000Z'),
      windowStart: new Date('2026-12-01T00:00:00.000Z'),
    },
  );

  const sell = simulation.orders.find((order) => order.side === 'sell');
  assert.equal(sell?.status, 'filled');
  assert.equal(sell?.fillPrice, 102); // the signal-minute bar open, not the day close
});
test('an empty-book close still fills at the day close when the minute-bar source is unavailable', async () => {
  const channelId = 'empty-book-quote-down';
  const buy = paperLeg({
    channelId,
    sourceId: 'buy-z',
    action: 'buy',
    code: '600519',
    name: '贵州茅台',
    signalAt: new Date('2026-12-01T01:30:00.000Z'),
  });
  const emptyBook = paperLeg({
    channelId,
    sourceId: 'empty-z',
    action: 'sell',
    code: '',
    name: '',
    emptyBook: true,
    signalAt: new Date('2026-12-02T01:33:00.000Z'),
  });
  const unavailable = new QuoteSourceUnavailableError('all', 'all providers failed');

  const simulation = await simulateChannelLegs(
    channelId,
    [buy, emptyBook],
    {
      bars: async (_code, start) => {
        if (start === '2026-12-01') {
          return [strictOneMinuteBar('2026-12-01 09:30', { open: 100, close: 100 })];
        }
        throw unavailable; // the sell day's minute-bar source is down
      },
      prevClose: async () => 100,
      dailyClose: async () => 105,
      latestPrice: async () => 100,
    },
    {
      asOf: new Date('2026-12-02T07:00:00.000Z'),
      windowStart: new Date('2026-12-01T00:00:00.000Z'),
    },
  );

  const sell = simulation.orders.find((order) => order.side === 'sell');
  assert.equal(sell?.status, 'filled');
  assert.equal(sell?.fillPrice, 105);
  assert.equal(simulation.positions.length, 0);
});

test('财经安妮 12-18 full post sells only 西安饮食 and never the holdings list', () => {
  const text =
    '👑 全英格尔 12-18 10:30 今天这个20cm的负反馈主要来自康力源了。我们下午再看看思特奇今天还是明天低吸另外一笔，盘前+昨晚都跟大家说过思特奇是竞价一笔低吸一笔的节奏，竞价不能一笔买满了  【持仓】思特奇、一半二六三、常山北明 【今日止盈】西安饮食20%-止盈  二六三减仓后利润垫在30%左右，大家悉知。常山北明今天不要跌破开盘价还算今天止跌。';
  const analysis = analyzePaperActionIntents(text, '财经安妮', '全英格尔', 'sell');
  assert.deepEqual(analysis.executable, [
    { code: '000721', name: '西安饮食', action: 'sell', quantityRatio: 1 },
  ]);
  // The holdings list is an audit-only mention here: it may leave
  // rejected_no_action rows, but no non-000721 executable intent.
  assert.equal(
    analysis.executable.some((intent) => ['300608', '002467', '000158'].includes(intent.code)),
    false,
  );
});

test('西安饮食20%-止盈 is a full sell, not a future 20% condition', () => {
  const analysis = analyzePaperActionIntents(
    '【今日止盈】西安饮食20%-止盈',
    null,
    null,
    'sell',
  );
  assert.deepEqual(analysis.executable, [
    { code: '000721', name: '西安饮食', action: 'sell', quantityRatio: 1 },
  ]);
});

test('a retrospective 减仓后 phrase does not create a fresh sell', () => {
  const analysis = analyzePaperActionIntents(
    '二六三减仓后利润垫在30%左右，大家悉知。',
    null,
    null,
    'sell',
  );
  assert.deepEqual(analysis.executable, []);
});

test('a standalone target binds a next-paragraph conditional and rejects it', () => {
  for (const phrase of ['如果冲高就卖', '冲高就减半']) {
    const analysis = analyzePaperActionIntents(`二六三\n\n${phrase}`, null, null, 'sell');
    assert.deepEqual(analysis.executable, [], phrase);
    assert.ok(
      analysis.issues.some((issue) => issue.code === '002467' && issue.reason === 'rejected_conditional'),
      phrase,
    );
  }
  const ordinary = analyzePaperActionIntents('二六三\n\n冲高取关nn', null, null, 'sell');
  assert.deepEqual(ordinary.executable, [
    { code: '002467', name: '二六三', action: 'sell' },
  ]);
});

test('bare sell-side 分批 is a half sell while bare buy-side 分批 stays ambiguous', () => {
  const huibo = analyzePaperActionIntents(
    '慧博分批减，一次不要减太多',
    null,
    null,
    'sell',
  );
  assert.deepEqual(huibo.executable, [
    { code: '301316', name: '慧博云通', action: 'sell', quantityRatio: 0.5 },
  ]);
  assert.deepEqual(huibo.issues, []);

  const batchBuy = analyzePaperActionIntents('西安饮食分批买入', null, null, 'buy');
  assert.deepEqual(batchBuy.executable, []);
  assert.ok(
    batchBuy.issues.some((issue) => issue.code === '000721' && issue.reason === 'rejected_ambiguous_action'),
  );

  const batchClear = analyzePaperActionIntents('西安饮食分批清仓', null, null, 'sell');
  assert.deepEqual(batchClear.executable, [
    { code: '000721', name: '西安饮食', action: 'sell', quantityRatio: 1 },
  ]);
});

test('a target-less 分批 buy does not inherit the previous target', async () => {
  const rows = [
    source({ sourceId: 'batch-a1', messageId: 'batch-a1', content: '买入贵州茅台' }),
    source({
      sourceId: 'batch-a2',
      messageId: 'batch-a2',
      content: '指数也涨起来了，前两天跌的时候都说的是分批买入了。',
      signalAt: new Date('2026-11-20T01:33:00.000Z'),
    }),
  ];
  const { deps } = depsFor(rows, ['ch_1'], async (params) =>
    new Map(params.rows.map((row) => [
      paperLedgerDecisionKey({
        channelId: row.channelId,
        sourceTable: row.sourceTable,
        sourceId: row.sourceId,
        parserVersion: PARSER_VERSION,
        signalContextVersion: row.signalContextVersion,
      }),
      'buy' as const,
    ])),
  );
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    deps,
  );
  assert.deepEqual(
    legs.map((leg) => [leg.sourceId, leg.code, leg.action]),
    [['batch-a1', '600519', 'buy']],
  );
});

test('colon + two-char shorthand resolves the stock and keeps the action', () => {
  const mingzhi = analyzePaperActionIntents(
    '【2026年度精英群】清北 · 12-21 10:39:31 鸣志：64以上出掉底仓',
    null,
    null,
    'sell',
  );
  assert.deepEqual(mingzhi.executable, [
    { code: '603728', name: '鸣志电器', action: 'sell' },
  ]);
  assert.deepEqual(mingzhi.issues, []);

  const qiyier = analyzePaperActionIntents(
    '【2026年度精英群】清北 · 12-21 10:39:35 七一二：加自选，开板换手买一笔',
    null,
    null,
    'buy',
  );
  assert.deepEqual(qiyier.executable, [
    { code: '603712', name: '七一二', action: 'buy' },
  ]);
  assert.deepEqual(qiyier.issues, []);
});

test('adjacent comma clause binds a genuine execution and does not cross stocks', () => {
  const positives: Array<[
    string,
    'buy' | 'sell',
    string,
    string,
    ({ quantityRatio?: number })?,
  ]> = [
    ['浙大网新，8.77低吸，', 'buy', '600797', '浙大网新'],
    ['浙大网新，8.18 s', 'sell', '600797', '浙大网新'],
    ['荣联科技，12.62低吸，', 'buy', '002642', '荣联科技'],
    ['乐鑫科技，端侧芯片加到30%', 'buy', '688018', '乐鑫科技'],
    ['电科网安，尾盘减掉刚跌停加的', 'sell', '002268', '电科网安'],
    ['电科芯片，减仓 指数好像有点绷不住了', 'sell', '600877', '电科芯片'],
    ['九阳股份，清仓nn', 'sell', '002242', '九阳股份', { quantityRatio: 1 }],
    ['七一二：加自选，开板换手买一笔', 'buy', '603712', '七一二'],
    ['李娟 操作建议 九阳股份，清仓nn', 'sell', '002242', '九阳股份', { quantityRatio: 1 }],
    ['李娟 操作建议 电科芯片，减仓 指数好像有点绷不住了', 'sell', '600877', '电科芯片'],
  ];
  for (const [text, action, code, name, extra] of positives) {
    const analysis = analyzePaperActionIntents(text, null, null, action);
    assert.deepEqual(analysis.executable, [{ code, name, action, ...extra }], text);
    assert.deepEqual(analysis.issues, [], text);
  }

  const crossed = analyzePaperActionIntents(
    '双环传动，茂莱光学进10%',
    null,
    null,
    'buy',
  );
  assert.deepEqual(crossed.executable, [
    { code: '688502', name: '茂莱光学', action: 'buy' },
  ]);
  assert.ok(
    crossed.issues.some((issue) => issue.code === '002472' && issue.reason === 'rejected_no_action'),
  );
});

test('comma-bridged conditionals and questions do not execute', () => {
  for (const [text, action] of [
    ['浙大网新，如果冲高就减仓', 'sell'],
    ['浙大网新，等跌到10元再低吸', 'buy'],
  ] as const) {
    const analysis = analyzePaperActionIntents(text, null, null, action);
    assert.deepEqual(analysis.executable, [], text);
    assert.ok(
      analysis.issues.some((issue) => issue.code === '600797' && issue.reason === 'rejected_conditional'),
      text,
    );
  }

  const question = analyzePaperActionIntents('浙大网新，低吸吗？', null, null, 'buy');
  assert.deepEqual(question.executable, []);
  assert.deepEqual(question.issues, []);

  const maotaiQuestion = analyzePaperActionIntents(
    '买入贵州茅台，宁德时代怎么看',
    null,
    null,
    'buy',
  );
  assert.deepEqual(maotaiQuestion.executable, [
    { code: '600519', name: '贵州茅台', action: 'buy' },
  ]);
  assert.deepEqual(maotaiQuestion.issues, [
    { code: '300750', name: '宁德时代', reason: 'rejected_no_action', action: 'buy' },
  ]);
});

test('suggestion and hedging language after the stock is not executed', () => {
  for (const text of [
    '九安医疗这个位置可考虑完成取关了，市场没量，上板概率不大',
    '首开拉升，适当减仓',
    '九安医疗适当减仓',
    '九安医疗可以适当减仓',
    '九安医疗小拉小减，大拉大减',
    '九安医疗本人今天适当减仓了',
    '英洛华有点弱，今天能挣钱出去，适当减仓做利润垫',
    '英洛华盘口转强，利润垫做出来了可以等等高点，小拉小减，大拉大减',
  ]) {
    const analysis = analyzePaperActionIntents(text, null, null, 'sell');
    assert.deepEqual(analysis.executable, [], text);
  }

  const headingWithClearAction = analyzePaperActionIntents(
    '李娟 操作建议 九阳股份，清仓nn',
    null,
    null,
    'sell',
  );
  assert.deepEqual(headingWithClearAction.executable, [
    { code: '002242', name: '九阳股份', action: 'sell', quantityRatio: 1 },
  ]);
});

// ---------------------------------------------------------------------------
// #143 问题 A：无标点的多动作消息里，「准备/计划/打算」这类未来意图只作用于
// 它自己那个标的，不得连坐同一条消息里前一个标的的已执行动作。
// ---------------------------------------------------------------------------

test('#143 a target with its own executed action is not dragged into the next target intent', () => {
  // 2026-12-18 09:29:51 原文（无标点）：电科数字的子句边界曾吃到东方通信的
  // 「准备卖」，被判成条件句而没有订单。
  const analysis = analyzePaperActionIntents(
    '电科数字开盘两个点我就卖了 东方通信我也开盘准备卖 然后超研股份开盘三个点我卖了',
    null,
    null,
    'sell',
  );
  assert.deepEqual(analysis.executable, [
    { code: '600850', name: '电科数字', action: 'sell', limitPercentAbovePrevClose: 2 },
    { code: '301602', name: '超研股份', action: 'sell', atOpen: true },
  ]);
  assert.deepEqual(analysis.issues, [
    { code: '600776', name: '东方通信', reason: 'rejected_conditional', action: 'sell' },
  ]);
});

test('#143 intent words still bind to their own target and real conditionals still reject', () => {
  // 本标的自己说「准备卖」仍然是条件句。
  for (const text of ['东方通信我也开盘准备卖', '电科数字我也准备卖']) {
    const analysis = analyzePaperActionIntents(text, null, null, 'sell');
    assert.deepEqual(analysis.executable, [], text);
    assert.ok(
      analysis.issues.some((issue) => issue.reason === 'rejected_conditional'),
      text,
    );
  }

  // 真条件句（「如果跌破就卖」）仍然判条件句。
  const conditional = analyzePaperActionIntents('电科数字如果跌破就卖', null, null, 'sell');
  assert.deepEqual(conditional.executable, []);
  assert.ok(
    conditional.issues.some(
      (issue) => issue.code === '600850' && issue.reason === 'rejected_conditional',
    ),
  );

  // 句首的共享条件对每个标的都仍然生效。
  const shared = analyzePaperActionIntents('如果跌破就卖 电科数字 东方通信', null, null, 'sell');
  assert.deepEqual(shared.executable, []);
  assert.deepEqual(
    shared.issues.map((issue) => issue.code).sort(),
    ['600776', '600850'],
  );

  // 没有自己动作的并列清单仍然共享句尾动作。
  const list = analyzePaperActionIntents('盛剑科技 中京电子清了', null, null, 'sell');
  assert.deepEqual(
    list.executable.map((intent) => intent.code),
    ['603324', '002579'],
  );

  // 2026-12-17 那条三个动作的消息解析不变。
  const regression = analyzePaperActionIntents(
    '德马科技开盘五个点我就卖了 然后鸣志电器三个多点我就卖 汇顶科技我开盘就卖了',
    null,
    null,
    'sell',
  );
  assert.deepEqual(regression.executable, [
    { code: '688360', name: '德马科技', action: 'sell', limitPercentAbovePrevClose: 5 },
    { code: '603728', name: '鸣志电器', action: 'sell', limitPercentAbovePrevClose: 3 },
    { code: '603160', name: '汇顶科技', action: 'sell', atOpen: true },
  ]);
  assert.deepEqual(regression.issues, []);
});

// ---------------------------------------------------------------------------
// #143 问题 B：条件卖单在当日 1 分钟线为空时，历史信号/显式 closeFallback 走
// 当日收盘价兜底；当日实时信号仍然拒单；prevClose 取不到不再静默降级。
// ---------------------------------------------------------------------------

const CONDITIONAL_SELL_AT = new Date('2026-12-17T01:29:43.000Z');
const CONDITIONAL_BUY_AT = new Date('2026-12-15T01:30:00.000Z');
const CONDITIONAL_PREV_CLOSE = 19.49;
const CONDITIONAL_DAY_CLOSE = 18.84;

function conditionalSellLegs(channelId: string): PaperTradeLeg[] {
  return [
    paperLeg({
      channelId,
      sourceId: 'conditional-buy',
      code: '688360',
      name: '德马科技',
      action: 'buy',
      signalAt: CONDITIONAL_BUY_AT,
    }),
    paperLeg({
      channelId,
      sourceId: 'conditional-sell',
      code: '688360',
      name: '德马科技',
      action: 'sell',
      limitPercentAbovePrevClose: 5,
      signalAt: CONDITIONAL_SELL_AT,
    }),
  ];
}

test('#143 a historical conditional sell fills at the day close when the day has no 1-minute bar', async () => {
  const channelId = 'conditional-close-fallback';
  const simulation = await simulateChannelLegs(
    channelId,
    conditionalSellLegs(channelId),
    {
      bars: async () => [],
      prevClose: async () => CONDITIONAL_PREV_CLOSE,
      dailyClose: async () => CONDITIONAL_DAY_CLOSE,
      latestPrice: async () => CONDITIONAL_DAY_CLOSE,
    },
    {
      asOf: new Date('2026-12-26T07:00:00.000Z'),
      windowStart: new Date('2026-12-01T00:00:00.000Z'),
    },
  );

  const sell = simulation.orders.find((order) => order.side === 'sell')!;
  assert.equal(sell.status, 'filled');
  assert.equal(sell.rejectReason, null);
  assert.equal(sell.fillPrice, CONDITIONAL_DAY_CLOSE);
  assert.ok(sell.qty > 0);
  // fillAt 语义统一：按收盘价成交的腿盖信号时刻，fillBarAt 记 15:00 收盘 bar。
  assert.equal(sell.fillAt?.toISOString(), CONDITIONAL_SELL_AT.toISOString());
  assert.equal(sell.fillBarAt?.toISOString(), '2026-12-17T07:00:00.000Z');
});

test('#143 a historical conditional sell that never touches its limit still fills at the close bar', async () => {
  const channelId = 'conditional-close-bar';
  const simulation = await simulateChannelLegs(
    channelId,
    conditionalSellLegs(channelId),
    {
      bars: async () => [
        strictOneMinuteBar('2026-12-17 09:30', { open: 20.38, high: 20.38, low: 20.1, close: 20.2 }),
        strictOneMinuteBar('2026-12-17 15:00', { open: 18.9, high: 19.0, low: 18.8, close: 18.84 }),
      ],
      prevClose: async () => CONDITIONAL_PREV_CLOSE,
      dailyClose: async () => CONDITIONAL_DAY_CLOSE,
      latestPrice: async () => CONDITIONAL_DAY_CLOSE,
    },
    {
      asOf: new Date('2026-12-26T07:00:00.000Z'),
      windowStart: new Date('2026-12-01T00:00:00.000Z'),
    },
  );

  const sell = simulation.orders.find((order) => order.side === 'sell')!;
  assert.equal(sell.status, 'filled');
  assert.equal(sell.fillPrice, 18.84);
  assert.equal(sell.fillAt?.toISOString(), CONDITIONAL_SELL_AT.toISOString());
  assert.equal(sell.fillBarAt?.toISOString(), '2026-12-17T07:00:00.000Z');
});

test('#143 a conditional sell that touches its limit keeps the touched bar time', async () => {
  const channelId = 'conditional-limit-touched';
  const simulation = await simulateChannelLegs(
    channelId,
    conditionalSellLegs(channelId),
    {
      bars: async () => [
        strictOneMinuteBar('2026-12-17 09:30', { open: 20.38, high: 20.6, low: 20.1, close: 20.2 }),
        strictOneMinuteBar('2026-12-17 15:00', { open: 18.9, high: 19.0, low: 18.8, close: 18.84 }),
      ],
      prevClose: async () => CONDITIONAL_PREV_CLOSE,
      dailyClose: async () => CONDITIONAL_DAY_CLOSE,
      latestPrice: async () => CONDITIONAL_DAY_CLOSE,
    },
    {
      asOf: new Date('2026-12-26T07:00:00.000Z'),
      windowStart: new Date('2026-12-01T00:00:00.000Z'),
    },
  );

  const sell = simulation.orders.find((order) => order.side === 'sell')!;
  assert.equal(sell.status, 'filled');
  assert.ok(Math.abs((sell.fillPrice ?? 0) - CONDITIONAL_PREV_CLOSE * 1.05) < 1e-6);
  assert.equal(sell.fillAt?.toISOString(), '2026-12-17T01:30:00.000Z');
  assert.equal(sell.fillBarAt?.toISOString(), '2026-12-17T01:30:00.000Z');
});

test('#143 a same-day conditional sell without 1-minute bars is still rejected', async () => {
  const channelId = 'conditional-live-no-bars';
  const simulation = await simulateChannelLegs(
    channelId,
    conditionalSellLegs(channelId),
    {
      bars: async () => [],
      prevClose: async () => CONDITIONAL_PREV_CLOSE,
      dailyClose: async () => CONDITIONAL_DAY_CLOSE,
      latestPrice: async () => CONDITIONAL_DAY_CLOSE,
    },
    {
      asOf: new Date('2026-12-17T07:00:00.000Z'),
      windowStart: new Date('2026-12-01T00:00:00.000Z'),
    },
  );

  const sell = simulation.orders.find((order) => order.side === 'sell')!;
  assert.equal(sell.status, 'rejected_unverifiable_market');
  assert.equal(sell.rejectReason, 'no_close_bar');
  assert.equal(sell.qty, 0);
  assert.equal(sell.fillPrice, null);
});

test('#143 a missing prevClose never silently fills a live conditional sell', async () => {
  const channelId = 'conditional-live-no-prev-close';
  const simulation = await simulateChannelLegs(
    channelId,
    conditionalSellLegs(channelId),
    {
      bars: async () => [],
      prevClose: async (_code, date) =>
        date === '2026-12-17' ? null : CONDITIONAL_PREV_CLOSE,
      dailyClose: async () => CONDITIONAL_DAY_CLOSE,
      latestPrice: async () => CONDITIONAL_DAY_CLOSE,
    },
    {
      asOf: new Date('2026-12-17T07:00:00.000Z'),
      windowStart: new Date('2026-12-01T00:00:00.000Z'),
    },
  );

  const sell = simulation.orders.find((order) => order.side === 'sell')!;
  assert.equal(sell.status, 'rejected_unverifiable_market');
  assert.equal(sell.rejectReason, 'no_prev_close');
  assert.equal(sell.qty, 0);
  assert.equal(sell.fillPrice, null);
});

test('#143 a missing prevClose fills a historical conditional sell at the day close, never at the open', async () => {
  const channelId = 'conditional-historical-no-prev-close';
  const simulation = await simulateChannelLegs(
    channelId,
    conditionalSellLegs(channelId),
    {
      bars: async () => [],
      prevClose: async (_code, date) =>
        date === '2026-12-17' ? null : CONDITIONAL_PREV_CLOSE,
      dailyClose: async () => CONDITIONAL_DAY_CLOSE,
      latestPrice: async () => CONDITIONAL_DAY_CLOSE,
    },
    {
      asOf: new Date('2026-12-26T07:00:00.000Z'),
      windowStart: new Date('2026-12-01T00:00:00.000Z'),
    },
  );

  const sell = simulation.orders.find((order) => order.side === 'sell')!;
  assert.equal(sell.status, 'filled');
  assert.equal(sell.fillPrice, CONDITIONAL_DAY_CLOSE);
  assert.equal(sell.quoteSource, 'eastmoney');
  assert.equal(sell.fillAt?.toISOString(), CONDITIONAL_SELL_AT.toISOString());
  assert.equal(sell.fillBarAt?.toISOString(), '2026-12-17T07:00:00.000Z');
});
