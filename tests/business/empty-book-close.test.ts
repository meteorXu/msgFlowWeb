import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PARSER_VERSION,
  collectTradeLegs,
  paperLedgerDecisionKey,
  type PaperRejectedIntent,
  type PaperSourceMessage,
} from '@/lib/paper-trading';
import {
  detectTradingSignals,
  type TradingAction,
} from '@/lib/trading-signal';

/**
 * #138 无标的的「本人已执行整本清仓 / 空仓」。
 *
 * 口径是保守的：只有本人已经执行、且说的是整本（不是某一只票）才算 sell。
 * 以下措辞全部是 owner 给的正例；负例逐条列出，一条都不许判 sell。
 */
const EXECUTED_EMPTY_BOOK = [
  '我清仓了',
  '已清仓',
  '已经清仓',
  '全部清仓',
  '今天全清了',
  '都清了',
  '全卖了',
  '卖完了',
  '清空',
  '已空仓',
  '空仓了',
  '账户已空仓',
  '持仓全部清仓',
  '持仓都卖出',
  '全部卖出',
  '全部止盈',
  '全部止损',
  '一键清仓',
];

const NOT_EXECUTED_EMPTY_BOOK = [
  // 条件句 / 假设
  '如果跌破就清仓',
  '如果跌破5日线就清仓',
  '要是不涨就全部清仓',
  '跌破止损线就一键清仓',
  // 未来计划
  '明天打算清仓',
  '明天清仓',
  '明日全部清仓',
  '我准备清仓',
  '我打算全部清仓',
  '准备空仓',
  // 提问
  '要不要清仓？',
  '清仓了吗',
  '全卖了吗',
  '你们清仓了吗',
  // 泛指他人 / 引用转述
  '大家都清仓了',
  '群友都清仓了',
  '他说他清仓了',
  '他说他已经清仓了',
  '博主说：我清仓了',
  // 劝别人操作
  '建议你清仓',
  '建议大家清仓',
  '老师让清仓',
  // 名物化 / 纪律
  '清仓是一种纪律',
  // 劝别人 / 泛指 / 互动块 / 新闻（2026-12-30 生产只读评估里实际出现的措辞）
  '抓紧机会就全部清仓',
  '那就应该空仓等55或者52埋进去呀',
  '有的能重仓有的就只能清仓',
  '大家一天快快20个点可以全卖哈',
  '没人说卖完了 麻烦看清楚',
  '我是空仓管住手啊',
  '【互动】 蓬莱仙客梁斌 10:17\n反正该卖的已经卖完了',
  '存储芯片巨头美光科技明年的高带宽存储器（HBM）已经卖完了',
  // 否定 / 过去
  '昨天没清仓',
  '今天没清仓',
  '还没清仓',
  '没有清仓',
  '昨天已经清仓了',
];

test('#138 executed empty-book closes are classified as sell', () => {
  for (const text of EXECUTED_EMPTY_BOOK) {
    const signal = detectTradingSignals(text);
    assert.equal(signal?.action, 'sell', `${text} should be sell, got ${signal?.action ?? 'null'}`);
    assert.ok(signal!.matched.length > 0, `${text} should carry a matched phrase`);
  }
});

test('#138 conditional / plan / question / reported / negated empty-book phrases are never sell', () => {
  for (const text of NOT_EXECUTED_EMPTY_BOOK) {
    const signal = detectTradingSignals(text);
    assert.notEqual(signal?.action, 'sell', `${text} must not be sell, got ${signal?.action ?? 'null'}`);
  }
});

test('#138 broker-app screenshots and menu buttons are never an empty-book close', () => {
  // 2026-12-30 生产评估：32 条候选里 27 条是券商 App 截图 OCR（「买入 卖出 撤单 持仓 查询 …
  // 持仓股 … 福赛科技 …」），「已清仓」「账户清仓」是菜单按钮 / 持仓栏的误读。
  const screenshot = [
    '【壹霆】\n同花顺\n平安证券\n**0679\n买入 卖出 撤单 持仓 查询\n人民币账户 CNY A股\n仓位 99.9%\n总资产 总盈亏\n持仓股\n市值 盈亏 持仓/可用 成本/现价\n福赛科技 **** **** 195.215\n7.675% **** 210.190',
    '资金余额 149795.73 可取金额 0.00 持仓盈亏 -75368.26\n冻结金额 0.00 股票市值 340065.00\n通用回购 止盈止损 账户清仓\n操作 证券代码 证券名称 股票余额 可用余额 冻结数量 成本价 市价 盈亏',
  ];
  for (const text of screenshot) {
    assert.notEqual(detectTradingSignals(text)?.action, 'sell', text.slice(0, 40));
  }
});

test('#138 short screenshot-style text is never an empty-book close', () => {
  // 2026-12-30 owner 实测：这些短文本里的「已清仓」是 OCR 从持仓栏 / 截图说明里读出来的。
  const shortScreenshots = [
    '[图片] 已清仓 仓位99.9%',
    '[图片] 已清仓',
    '【图片】已清仓',
    '截图 已清仓',
    '已清仓（图片）',
    '持仓截图：已清仓',
    '仓位99.9% 已清仓',
    // 典型券商账户字段 + 清仓词
    '总资产 100万 已清仓',
    '可用金额 0.00 账户清仓',
    '人民币账户 已清仓',
  ];
  for (const text of shortScreenshots) {
    assert.notEqual(detectTradingSignals(text)?.action, 'sell', text);
  }
});

test('#138 own-voice statements keep selling after the short-screenshot guard', () => {
  const ownVoice = [
    '我清仓了',
    '已清仓',
    '今天全部清仓，暂时不看了',
    '我的操作：清仓了',
    '尾盘全部卖出',
    '清仓了，明天再说',
    // 带解释性文字的长句：不是短截图
    '我清仓了，这波行情不好做，先休息一段时间，等量起来再回来',
    '已清仓，接下来空仓观望，等市场量能恢复再说',
  ];
  for (const text of ownVoice) {
    assert.equal(detectTradingSignals(text)?.action, 'sell', text);
  }
});

test('#138 bare position states stay position, not sell', () => {
  // 「今天空仓」「空仓」是仓位状态，不是一笔已执行的清仓。
  assert.equal(detectTradingSignals('今天空仓')?.action, 'position');
  assert.equal(detectTradingSignals('空仓')?.action, 'position');
  // 清空自选股 / 关注列表不是清仓持仓
  assert.notEqual(detectTradingSignals('清空自选股')?.action, 'sell');
  assert.notEqual(detectTradingSignals('今天清空了自选')?.action, 'sell');
});

test('#138 an empty-book close inside a longer own-voice message is still sell', () => {
  assert.equal(detectTradingSignals('今天全部清仓，暂时不看了')?.action, 'sell');
  assert.equal(detectTradingSignals('我的操作：清仓了')?.action, 'sell');
  assert.equal(detectTradingSignals('尾盘全部卖出')?.action, 'sell');
  assert.equal(detectTradingSignals('清仓了，明天再说')?.action, 'sell');
});

test('#138 single-stock sells keep their existing behaviour', () => {
  // 带标的的清仓 / 卖出：原来就是 sell，改完必须还是 sell，且匹配词不变。
  assert.deepEqual(detectTradingSignals('宁波东力清仓了')?.matched, ['清仓了']);
  assert.equal(detectTradingSignals('宁波东力全部卖出')?.action, 'sell');
  assert.equal(detectTradingSignals('减仓 600519，兑现一部分')?.action, 'sell');
});

test('#138 a foreign speaker block with an empty-book close is dropped', () => {
  // 配置了 KOL 昵称时，别人的发言块要被整体遮掉（复用 prepareSignalText）。
  // 与带标的的卖出用同一个说话人门禁：带日期时间戳的他人类别头部。
  const ctx = { channelName: '无敌雷神', kolNickname: '无敌雷神' };
  assert.equal(detectTradingSignals('张三 2026-12-30 10:21:32\n我清仓了', ctx), null);
  assert.equal(detectTradingSignals('张三 2026-12-30 10:21:32\n全部清仓', ctx), null);
  // 没有配置 KOL 昵称时不做异名发言人判定（与现有口径一致）。
  assert.equal(detectTradingSignals('张三 2026-12-30 10:21:32\n我清仓了')?.action, 'sell');
});

// ---------------------------------------------------------------------------
// paper-trading: the emptyBook branch must fire for the targetless phrasing
// and must not double-order a single-stock sell.
// ---------------------------------------------------------------------------

type DecisionMap = Map<string, TradingAction | null>;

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

function sellAllDecisions(_params: { rows: readonly PaperSourceMessage[] }): Promise<DecisionMap> {
  return Promise.resolve(new Map(_params.rows.map((row) => [
    paperLedgerDecisionKey({
      channelId: row.channelId,
      sourceTable: row.sourceTable,
      sourceId: row.sourceId,
      parserVersion: PARSER_VERSION,
      signalContextVersion: row.signalContextVersion,
    }),
    'sell' as const,
  ])));
}

function depsFor(
  rows: PaperSourceMessage[],
  onRejected?: (rejection: PaperRejectedIntent) => void,
) {
  return {
    loadActiveChannelIds: async () => ['ch_1'],
    loadMessages: async () => rows,
    resolveDecisions: sellAllDecisions,
    ...(onRejected ? { onRejected } : {}),
  };
}

test('#138 collectTradeLegs turns targetless empty-book closes into one empty-book sell leg, no rejection', async () => {
  const rejections: PaperRejectedIntent[] = [];
  const rows = EXECUTED_EMPTY_BOOK.map((content, index) =>
    source({ sourceId: `eb_${index}`, messageId: `eb_${index}`, content }),
  );
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    depsFor(rows, (rejection) => rejections.push(rejection)),
  );
  assert.equal(legs.length, EXECUTED_EMPTY_BOOK.length);
  for (const leg of legs) {
    assert.equal(leg.action, 'sell');
    assert.equal(leg.emptyBook, true);
    assert.equal(leg.code, '');
  }
  assert.equal(rejections.filter((r) => r.reason === 'rejected_no_target').length, 0);
});

test('#138 collectTradeLegs emits exactly one empty-book leg for a repeated close in one message', async () => {
  const rejections: PaperRejectedIntent[] = [];
  const rows = [source({ content: '全部清仓，清仓了，卖完了' })];
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    depsFor(rows, (rejection) => rejections.push(rejection)),
  );
  assert.equal(legs.length, 1);
  assert.equal(legs[0]!.emptyBook, true);
  assert.equal(rejections.length, 0);
});

test('#138 collectTradeLegs keeps a single-stock close on the plain sell path (no emptyBook, no duplicate)', async () => {
  const rejections: PaperRejectedIntent[] = [];
  const rows = [
    source({ sourceId: 's1', messageId: 's1', content: '宁波东力清仓了' }),
    source({ sourceId: 's2', messageId: 's2', content: '宁波东力我清仓了' }),
  ];
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    depsFor(rows, (rejection) => rejections.push(rejection)),
  );
  // 带标的的「清仓了」：每条消息恰好一条普通卖出 leg，指向那只票，
  // 既不是整本清仓，也不会在整本清仓之外再下一条单票卖出（不重复下单）。
  assert.equal(legs.length, 2);
  for (const leg of legs) {
    assert.equal(leg.action, 'sell');
    assert.equal(leg.emptyBook, undefined);
    assert.equal(leg.code, '002164');
  }
  assert.equal(rejections.filter((r) => r.reason === 'rejected_no_target').length, 0);
});

test('#138 collectTradeLegs does not add an empty-book leg next to a targeted sell', async () => {
  // 同一条消息里既有带标的的卖出、又有整本清仓措辞：整本清仓是更强的指令，
  // 只出一条 emptyBook leg（不会同时再出一条单票卖出）。这是 EMPTY_BOOK_RE 的既有口径。
  const rows = [source({ content: '宁波东力全部卖出' })];
  const legs = await collectTradeLegs(
    { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    depsFor(rows),
  );
  assert.equal(legs.length, 1);
  assert.equal(legs[0]!.emptyBook, true);
});
