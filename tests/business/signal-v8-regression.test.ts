import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  SIGNAL_RULE_VERSION,
  detectTradingSignals,
  findTradeActionHits,
} from '@/lib/trading-signal';
import {
  analyzePaperActionIntents,
  analyzePaperIntents,
  sliceIntents,
} from '@/lib/paper-trading';

const researchSample = [
  '卖方私信',
  '【华西电子卜灿华团队】',
  '投资建议：关注先进数通',
  '风险提示：行业需求不及预期',
  '具体信息欢迎联系华西电子团队卜灿华(SAC：S1120524120006)',
].join('\n');

const bofaStorageReport = [
  '美银——全球存储科技跟踪——估值见底、网络研讨会纪要及2028年下行情景',
  '',
  '存储股估值已处于周期底部。',
  '历史经验显示，存储股通常在上行周期终结前2–3个季度见顶。',
].join('\n');

const bofaStoragePdf = '美银——全球存储科技跟踪——估值见底、网络研讨会纪要及2028年下行情景.pdf ?';

const guosenRubberReport = [
  '卖方私信 【国信农业】橡胶上涨点评：供应紧张与油价共振，涨价有望在年底加速',
  '',
  '结论：当前国内贸易及生产端库存双低。',
  '标的：建议逢低关注海南橡胶。',
].join('\n');

const brokerHeadingReport = [
  '天风军工】苏试试验调研要点',
  '',
  '业绩指引：预计2026-2028年公司归母净利润持续提升。',
  '-----天风军工团队 许宸溪/李原竹',
].join('\n');

test('v8: 半路买入里的 0.5 按仓位理解，不按股价理解', () => {
  const signal = detectTradingSignals('vigoss\n我半路0.5的先进数通');
  assert.equal(signal?.action, 'buy');
  assert.equal(signal?.ruleVersion, SIGNAL_RULE_VERSION);
  assert.deepEqual(
    sliceIntents('vigoss\n我半路0.5的先进数通'),
    [{ code: '300541', name: '先进数通' }],
  );
});

test('v10: 卖方研报标题、PDF 与正文「标的：」按文档体裁处理', () => {
  for (const text of [
    bofaStorageReport,
    bofaStoragePdf,
    guosenRubberReport,
    brokerHeadingReport,
  ]) {
    const signal = detectTradingSignals(text);
    assert.equal(signal?.action, 'research', text.slice(0, 24));
    assert.equal(signal?.ruleVersion, SIGNAL_RULE_VERSION);
    assert.deepEqual(
      analyzePaperIntents(text, '猫十三', null, signal?.action),
      { executable: [], etfs: [] },
      text.slice(0, 24),
    );
  }
});

test('v8: 配置昵称后，明确异名发言人的买卖与研报整条跳过', () => {
  const context = { channelName: '财经安妮', kolNickname: '全英格尔' };
  assert.equal(
    detectTradingSignals('别的老师 11-29 09:10\n今天买入北方华创 002371', context),
    null,
  );
  assert.equal(
    detectTradingSignals('别的老师 11-29 09:10\n清仓北方华创 002371', context),
    null,
  );
  assert.equal(
    detectTradingSignals('别的老师 11-29 09:10\n' + researchSample, context),
    null,
  );
});

test('v8: 本人昵称与时间戳紧贴时保留转述中的已执行事实', () => {
  const context = { channelName: '壹霆', kolNickname: '趋势不简单' };
  const signal = detectTradingSignals(
    '趋势不简单2026-11-1710:03:14\n\n博主说：我买了一百股的蘅东光后面做观察仓',
    context,
  );
  assert.equal(signal?.action, 'buy');
});

test('v8: 配置昵称本人发言和无明确发言人头仍走正常分类', () => {
  const context = { channelName: '财经安妮', kolNickname: '全英格尔' };
  assert.equal(
    detectTradingSignals('全英格尔 11-29 09:10\n今天买入北方华创 002371', context)?.action,
    'buy',
  );
  assert.equal(
    detectTradingSignals('【全英格尔】 11-29 09:10\n今天买入北方华创 002371', context)?.action,
    'buy',
  );
  assert.equal(
    detectTradingSignals('今天买入北方华创 002371', context)?.action,
    'buy',
  );
});

test('v8: 卖方研报结构证据可识别，券商标题不会被误当异名发言人', () => {
  assert.equal(detectTradingSignals(researchSample)?.action, 'research');
  assert.equal(
    detectTradingSignals(researchSample, {
      channelName: '财经安妮',
      kolNickname: '全英格尔',
    })?.action,
    'research',
  );
});

test('v8: 模拟盘只提取配置昵称本人或无发言人头消息中的标的', () => {
  const contextName = '财经安妮';
  const nickname = '全英格尔';
  assert.deepEqual(
    analyzePaperIntents('别的老师 11-29 09:10\n今天买入北方华创 002371', contextName, nickname),
    { executable: [], etfs: [] },
  );
  assert.deepEqual(
    sliceIntents('全英格尔 11-29 09:10\n今天买入北方华创 002371', contextName, nickname),
    [{ code: '002371', name: '北方华创' }],
  );
  assert.deepEqual(
    sliceIntents('今天买入北方华创 002371', contextName, nickname),
    [{ code: '002371', name: '北方华创' }],
  );
});

test('v11: 裸「不」结尾的疑问句不是买入信号', () => {
  const text = '天空飘过一朵云\n襄阳能加点不';
  assert.equal(detectTradingSignals(text), null);
  assert.deepEqual(analyzePaperActionIntents(text, null, null, 'buy'), {
    executable: [],
    issues: [],
    etfs: [],
  });
});

test('v11: 日期预期是盘前计划，不进入模拟盘', () => {
  const text = '叶震哥助理\n11月17日预期：\n关注左侧的低吸做T点';
  const signal = detectTradingSignals(text, {
    reference: new Date('2026-11-16T00:00:00+08:00'),
  });
  assert.equal(signal?.action, 'plan');
  assert.equal(signal?.ruleVersion, SIGNAL_RULE_VERSION);
  assert.deepEqual(analyzePaperActionIntents(text, null, null, 'plan'), {
    executable: [],
    issues: [],
    etfs: [],
  });
});

test('v11: 「的话」条件计划不得成为可执行交易', () => {
  const text = '——冰山冷热，建议大幅高开的话完成取关。';
  const signal = detectTradingSignals(text);
  assert.equal(signal?.action, 'plan');
  assert.equal(signal?.ruleVersion, SIGNAL_RULE_VERSION);
  assert.deepEqual(analyzePaperActionIntents(text, null, null, 'plan'), {
    executable: [],
    issues: [],
    etfs: [],
  });
});

test('v11: 无执行目标的回踩价格方法归个人经验', () => {
  const text = '回踩10日7.76附近就加。';
  const signal = detectTradingSignals(text);
  assert.equal(signal?.action, 'experience');
  assert.equal(signal?.ruleVersion, SIGNAL_RULE_VERSION);
  assert.deepEqual(analyzePaperActionIntents(text, null, null, 'experience'), {
    executable: [],
    issues: [],
    etfs: [],
  });
});

test('v11: 「机器人板块」不再被当成机器人 300024 的可执行买入', () => {
  const text = '机器人板块今天冲高更多是卖点...下周分歧还能低吸。';
  const signal = detectTradingSignals(text);
  assert.equal(signal?.action, 'experience');
  assert.equal(signal?.ruleVersion, SIGNAL_RULE_VERSION);
  assert.deepEqual(analyzePaperActionIntents(text, null, null, 'experience'), {
    executable: [],
    issues: [],
    etfs: [],
  });
});

test('v11: 华西卖方资料即使带动作词也保持研报体裁', () => {
  const samples = [
    [
      '【华西电子卜灿华团队】',
      '华西电子行业周报',
      '投资建议：关注先进数通',
      '风险提示：行业需求不及预期',
      '具体信息欢迎联系华西电子团队卜灿华(SAC：S1120524120006)',
    ].join('\n'),
    [
      '【华西电子卜灿华团队】',
      '电子行业跟踪报告',
      '投资建议：维持板块推荐评级',
      '风险提示：下游需求波动',
      '具体信息欢迎联系华西电子团队卜灿华(SAC：S1120524120006)',
    ].join('\n'),
  ];

  for (const text of samples) {
    const signal = detectTradingSignals(text);
    assert.equal(signal?.action, 'research');
    assert.equal(signal?.ruleVersion, SIGNAL_RULE_VERSION);
    assert.deepEqual(analyzePaperActionIntents(text, null, null, 'research'), {
      executable: [],
      issues: [],
      etfs: [],
    });
  }
});

test('v12: 结构化方法与已执行事实使用不同的判断边界', () => {
  const cases = [
    // 2026-11-26 13:30, cmwvk6oqb0j64bmb99gjn1uti: 当前点位是方法示例，不是当日成交。
    ['中京电子这里又是个低吸点。', 'experience'],
    // 2026-12-01 09:27, cmx40prog0niiba5l44fnnugw: 弱市水下离场是可复用纪律。
    ['情绪，天圣制药+1.38%，证通电子大单一字，宁波东力-1.18%，D头不强 克来机电跌停，九阳股份跌停，真视通跌停，K头强 竞价情绪空方胜 今天情绪的关键是九阳，竞价跌停，开盘要是封死跌停，基本确认高位退潮，短线票水下都是离场点 要是开盘反核超预期，才能稳住空头，不然震荡过后还是容易回封跌停', 'experience'],
    // 2026-12-03 11:08, cmx70cu9o6wwvflj0qn1l7gs9: 条件止盈是策略，不是已执行卖出。
    ['“唯产品论”研究院:又把移动平均带三类买卖点给忘了啊，对于长飞光纤就是观察中期均线组的压制性，如果遇阻是要减仓止盈策略的（直接穿过去，还是有难度的）。', 'experience'],
    // 2026-12-03, cmx6z7svs6veyflj0ubzzsvby: “跌破后按规则止盈”是方法。
    ['格兰投研：茂莱当题材炒就行了 涨多了就卖一点儿 主涨段盯着15分钟级别布林中轨 跌破就按三位一体正常止盈', 'experience'],
    // 2026-12-03 09:36, cmx6vwmhi0nsxei02txqutqr9: 冲高卸货、调整接回是一组节奏方法。
    ['【老师】: 华胜天成：板块二阶段第六天，有分歧调整预期。冲高先卸货拿下这轮价值，等后续调整，再低吸接回。', 'experience'],
    // 2026-12-03, cmx6x10iq0q36ei02wtcaxkw9: 明确不做减仓是当前判断方法。
    ['无敌雷神 感觉市场情绪非常好，可能还有中阳线，所以暂时不做减仓相关的操作', 'experience'],
    // 2026-12-03 11:21, cmx6z6itz6vdqflj0sdhr0oqm: “至少也是减仓点”是点位判断。
    ['对，至少也是减仓点。回复@同同知行要合一：卖了花生，早盘第一次拉起来就该卖', 'experience'],
    // 2026-12-03 09:50, cmx6wk2di0p0wei02vxffh7zx: “止盈的话”是在讲处理原则。
    ['梅花庄止盈的话，适当自洽一点吧，圈内没法给这么细的指导，因为每个人的成本都不一样，所以只能够趋势稍微看长一点，但这样也难免中间会有一些波动，所以你要结合自己的内心感受去让自己做的舒服，我认为物理AI还没有结束。', 'experience'],
    // 2026-11-17 10:03, cmwk1t08v05a9l1g68dzlz871: 转述中仍有明确的本人已买入事实。
    ['博主说：我买了一百股的蘅东光后面做观察仓', 'buy'],
    // 2026-12-03 14:51, cmx775v8o7alaflj0wodbyc48: 明确的本人卖出动作。
    ['【老师】金螳螂割肉了。', 'sell'],
  ] as const;

  for (const [text, expected] of cases) {
    const signal = detectTradingSignals(text);
    assert.equal(signal?.action, expected, text.slice(0, 36));
    assert.equal(signal?.ruleVersion, SIGNAL_RULE_VERSION);
  }
});

test('v12: 第一人称计划不压过盘前计划，真实操作仍压过标题', () => {
  const planned = detectTradingSignals('明日思路\n我的计划是低吸北方华创 002371');
  assert.equal(planned?.action, 'plan');
  assert.equal(planned?.ruleVersion, SIGNAL_RULE_VERSION);

  const executed = detectTradingSignals('我的操作：早上低吸了北方华创，仓位三成');
  assert.equal(executed?.action, 'buy');
  assert.equal(executed?.ruleVersion, SIGNAL_RULE_VERSION);
});

test('v15: 历史人工改判中的高风险边界全部命中', () => {
  const fixture = JSON.parse(
    readFileSync(
      'docs/kol-signal-overrides/2026-12-09-current/override-records.json',
      'utf8',
    ),
  ) as {
    records: Array<{
      auditIndex: number;
      channelName: string;
      kolNickname: string | null;
      source: { content: string };
    }>;
  };
  const recordsByAuditIndex = new Map(
    fixture.records.map((record) => [record.auditIndex, record]),
  );
  const expectedByIndex: Record<number, string | null> = {
    14: 'buy',
    16: null,
    23: 'plan',
    25: 'plan',
    32: null,
    44: 'plan',
    62: 'plan',
    63: 'plan',
    64: 'plan',
    71: 'plan',
    72: 'plan',
    74: 'plan',
    84: 'plan',
    87: 'plan',
    90: null,
    108: null,
    109: null,
    113: null,
  };

  for (const [indexText, expected] of Object.entries(expectedByIndex)) {
    const index = Number(indexText);
    const record = recordsByAuditIndex.get(index);
    assert.ok(record, `missing audit record ${index}`);
    const signal = detectTradingSignals(record.source.content, {
      channelName: record.channelName,
      kolNickname: record.kolNickname,
    });
    assert.equal(
      signal?.action ?? null,
      expected,
      `record ${index}: ${record.source.content.slice(0, 80)}`,
    );
    if (signal) assert.equal(signal.ruleVersion, SIGNAL_RULE_VERSION);
  }
});

test('v15: 未配置 KOL 昵称时，时间结构的多人聊天不能猜成本人成交', () => {
  const transcript = [
    '缠中学禅:你反正每次都有自己的想法的',
    '2026-11-20 10:09:讯阅',
    '深圳大兵:老师，创业板指数我还有底仓在，准备加仓了',
  ].join('\n');

  assert.equal(detectTradingSignals(transcript), null);
  assert.deepEqual(findTradeActionHits(transcript), []);

  const signedOwner = '缠中学禅 2026-11-20 10:09 创业板指数我还有底仓，准备加仓了';
  assert.equal(detectTradingSignals(signedOwner)?.action, 'position');
  assert.deepEqual(findTradeActionHits(signedOwner), []);
});
