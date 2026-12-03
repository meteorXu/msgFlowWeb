import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SIGNAL_RULE_VERSION,
  detectTradingSignals,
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
      analyzePaperIntents(text, '猫十三', null),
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
