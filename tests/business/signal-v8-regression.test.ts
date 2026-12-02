import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SIGNAL_RULE_VERSION,
  detectTradingSignals,
} from '@/lib/trading-signal';
import {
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

test('v8: 半路买入里的 0.5 按仓位理解，不按股价理解', () => {
  const signal = detectTradingSignals('我半路0.5的先进数通');
  assert.equal(signal?.action, 'buy');
  assert.equal(signal?.ruleVersion, SIGNAL_RULE_VERSION);
  assert.deepEqual(
    sliceIntents('我半路0.5的先进数通'),
    [{ code: '300541', name: '先进数通' }],
  );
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
