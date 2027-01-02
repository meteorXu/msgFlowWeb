import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import {
  applyTwoStageVerdicts,
  buildChannelDigestRecords,
  describeBatchFailure,
  hasResolvableStockInText,
  isSecondStageEnabled,
  SECOND_STAGE_ENV_KEY,
  selectArbitrationCandidates,
  summarizeChannelWithCoverage,
  type ChannelSummary,
  type DigestCandidate,
  type DigestLlmCaller,
  type DigestVerdictSets,
} from "@/lib/channel-digest";
import type { CallLLMOptions, LLMResult } from "@/lib/llm";

/**
 * 两阶段仲裁（#155）的回归测试。
 *
 * 规则 R3：**疑难子集里只有两轮都 confirmed 才 confirmed**，其余一律 unsure（进待确认队列）。
 * 疑难子集 = 首轮 unsure / 未表态 + 首轮 confirmed 但确认层自己用仓库词典解析不出具体个股。
 * 「首轮与规则层矛盾」覆盖≈0（真值集 193 条里只有 1 条），故意不用。
 */

/**
 * 第二轮开关（#157）：**默认关闭**，只有显式设 DIGEST_SECOND_STAGE_ENABLED 才发第二轮。
 * 依赖第二轮的用例必须自己把开关打开；afterEach 把它清掉，避免用例之间互相污染。
 */
afterEach(() => {
  delete process.env[SECOND_STAGE_ENV_KEY];
});

function enableSecondStage(): void {
  process.env[SECOND_STAGE_ENV_KEY] = "1";
}

function item(index: number, content: string, ruleHint?: string): DigestCandidate {
  return {
    id: `m${index}`,
    channelId: "ch_test",
    channel: "测试频道",
    time: `09:${String(index).padStart(2, "0")}`,
    content,
    ...(ruleHint ? { ruleHint } : {}),
  };
}

function ok(content: string, model = "fake-model"): LLMResult {
  return {
    ok: true,
    content,
    inputTokens: 1,
    outputTokens: 1,
    cost: 0,
    model,
    latencyMs: 1,
    provider: "openai",
  };
}

function failed(error = "boom"): LLMResult {
  return { ok: false, error, model: "fake-model", latencyMs: 1, provider: "openai" };
}

function verdict(sets: Partial<DigestVerdictSets>): string {
  return JSON.stringify({
    summary: "基调",
    points: [],
    confirmedIds: sets.confirmedIds ?? [],
    noiseIds: sets.noiseIds ?? [],
    unsureIds: sets.unsureIds ?? [],
  });
}

/** 按 purpose 分别回话：首轮 / 补问 / 第二轮仲裁。 */
function callerByPurpose(responses: {
  first?: () => LLMResult;
  followup?: () => LLMResult;
  arbitration?: () => LLMResult;
}): { caller: DigestLlmCaller; calls: CallLLMOptions[] } {
  const calls: CallLLMOptions[] = [];
  const caller: DigestLlmCaller = async (options) => {
    calls.push(options);
    if (options.purpose?.endsWith("_arbitration")) {
      return responses.arbitration ? responses.arbitration() : ok(verdict({}));
    }
    if (options.purpose?.endsWith("_coverage_followup")) {
      return responses.followup ? responses.followup() : ok(verdict({}));
    }
    return responses.first ? responses.first() : ok(verdict({}));
  };
  return { caller, calls };
}

function systemPrompt(options: CallLLMOptions): string {
  return options.messages.find((message) => message.role === "system")?.content ?? "";
}

function userContent(options: CallLLMOptions): string {
  return options.messages.map((message) => message.content).join("\n");
}

function purposes(calls: CallLLMOptions[]): string[] {
  return calls.map((call) => call.purpose ?? "");
}

// ---- 疑难子集选取 --------------------------------------------------------

test("疑难子集 = 首轮 unsure / 未表态 + 首轮 confirmed 但解析不出具体个股", () => {
  const items = [
    item(0, "我减了慧博"), // 首轮 confirmed + 词典解析得出 → 不进
    item(1, "宇信出掉吧"), // 首轮 confirmed + 解析不出 → 进
    item(2, "今天全清了"), // 首轮 noise → 不进
    item(3, "格尔再减 刚6个点"), // 首轮 unsure → 进
    item(4, "随便聊聊行情"), // 首轮未表态 → 进
  ];
  const hard = selectArbitrationCandidates(items, {
    confirmedIds: ["m0", "m1"],
    noiseIds: ["m2"],
    unsureIds: ["m3"],
  });
  assert.deepEqual(hard.map((candidate) => candidate.id), ["m1", "m3", "m4"]);
  assert.deepEqual(hard[0].reasons, ["stage1_confirmed_without_resolvable_stock"]);
  assert.deepEqual(hard[1].reasons, ["stage1_unsure"]);
  assert.deepEqual(hard[2].reasons, ["stage1_unstated"]);
});

test("不用「首轮与规则层矛盾」当触发条件：规则层参考行报条件句也不进疑难子集", () => {
  const items = [item(0, "我减了慧博", "动作词：卖出「减」；动作片段含条件句")];
  const hard = selectArbitrationCandidates(items, {
    confirmedIds: ["m0"],
    noiseIds: [],
    unsureIds: [],
  });
  assert.deepEqual(hard, []);
});

test("hasResolvableStockInText 用仓库词典 findStocksInText 做代理", () => {
  assert.equal(hasResolvableStockInText("我减了慧博", "测试频道"), true);
  assert.equal(hasResolvableStockInText("天融信还是没动", "测试频道"), true);
  assert.equal(hasResolvableStockInText("宇信出掉吧", "测试频道"), false);
  assert.equal(hasResolvableStockInText("今天全清了", "测试频道"), false);
  assert.equal(hasResolvableStockInText("", "测试频道"), false);
});

// ---- 开关（#157）--------------------------------------------------------

test("isSecondStageEnabled 只认 1 / true / on / yes，其余一律关", () => {
  assert.equal(isSecondStageEnabled({}), false);
  assert.equal(isSecondStageEnabled({ [SECOND_STAGE_ENV_KEY]: "" }), false);
  assert.equal(isSecondStageEnabled({ [SECOND_STAGE_ENV_KEY]: "0" }), false);
  assert.equal(isSecondStageEnabled({ [SECOND_STAGE_ENV_KEY]: "off" }), false);
  assert.equal(isSecondStageEnabled({ [SECOND_STAGE_ENV_KEY]: "false" }), false);
  assert.equal(isSecondStageEnabled({ [SECOND_STAGE_ENV_KEY]: "1" }), true);
  assert.equal(isSecondStageEnabled({ [SECOND_STAGE_ENV_KEY]: "true" }), true);
  assert.equal(isSecondStageEnabled({ [SECOND_STAGE_ENV_KEY]: "ON" }), true);
  assert.equal(isSecondStageEnabled({ [SECOND_STAGE_ENV_KEY]: " yes " }), true);
});

test("开关默认关闭：不发起第二轮调用，最终判定等于首轮", async () => {
  delete process.env[SECOND_STAGE_ENV_KEY];
  const items = [
    item(0, "我减了慧博"), // 非疑难
    item(1, "宇信出掉吧"), // 疑难：首轮 confirmed 但解析不出
    item(2, "今天全清了"), // 首轮 noise
    item(3, "格尔再减 刚6个点"), // 疑难：首轮 unsure
  ];
  const { caller, calls } = callerByPurpose({
    first: () => ok(verdict({ confirmedIds: ["m0", "m1"], noiseIds: ["m2"], unsureIds: ["m3"] })),
    arbitration: () => ok(verdict({ confirmedIds: ["m1", "m3"], noiseIds: [], unsureIds: [] })),
  });

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
  });

  assert.deepEqual(purposes(calls), ["channel_digest_intraday_channel"], "只发首轮");
  assert.equal(outcome.arbitrationCalls, 0);
  assert.ok(outcome.summary);
  // 最终判定 = 首轮：疑难条目也不改判。
  assert.deepEqual([...outcome.summary.confirmedIds].sort(), ["m0", "m1"]);
  assert.deepEqual(outcome.summary.noiseIds, ["m2"]);
  assert.deepEqual(outcome.summary.unsureIds, ["m3"]);
  assert.deepEqual(outcome.summary.unreviewedIds, ["m3"]);
  assert.equal(
    outcome.batchFailures.filter((failure) => failure.stage === "second_round").length,
    0,
    "关闭时不应该出现第二轮失败记录",
  );
});

test("开关 on：行为不变（疑难子集照旧进第二轮）", async () => {
  enableSecondStage();
  const items = [item(0, "我减了慧博"), item(1, "宇信出掉吧")];
  const { caller, calls } = callerByPurpose({
    first: () => ok(verdict({ confirmedIds: ["m0", "m1"], noiseIds: [], unsureIds: [] })),
    arbitration: () => ok(verdict({ confirmedIds: ["m1"], noiseIds: [], unsureIds: [] })),
  });

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
  });

  assert.deepEqual(purposes(calls), [
    "channel_digest_intraday_channel",
    "channel_digest_intraday_arbitration",
  ]);
  assert.equal(outcome.arbitrationCalls, 1);
  assert.deepEqual([...outcome.summary!.confirmedIds].sort(), ["m0", "m1"]);
});

test("显式 arbitrationMaxCalls 仍然优先于开关（单测/特殊调用方）", async () => {
  delete process.env[SECOND_STAGE_ENV_KEY];
  const items = [item(0, "我减了慧博"), item(1, "宇信出掉吧")];
  const { caller, calls } = callerByPurpose({
    first: () => ok(verdict({ confirmedIds: ["m0", "m1"], noiseIds: [], unsureIds: [] })),
    arbitration: () => ok(verdict({ confirmedIds: ["m1"], noiseIds: [], unsureIds: [] })),
  });

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    arbitrationMaxCalls: 1,
  });

  assert.equal(calls.length, 2);
  assert.equal(outcome.arbitrationCalls, 1);
});

// ---- R3 合并规则 ---------------------------------------------------------

test("R3：疑难子集里只有两轮都 confirmed 才 confirmed", () => {
  const first: DigestVerdictSets = {
    confirmedIds: ["both", "flip", "secondUnsure", "secondMissing"],
    noiseIds: ["firstNoise"],
    unsureIds: ["firstUnsure"],
  };
  const second: DigestVerdictSets = {
    confirmedIds: ["both", "firstUnsure", "firstNoise"],
    noiseIds: ["flip"],
    unsureIds: ["secondUnsure"],
  };
  const out = applyTwoStageVerdicts(first, second, [
    "both",
    "flip",
    "secondUnsure",
    "secondMissing",
    "firstNoise",
    "firstUnsure",
  ]);
  assert.deepEqual(out.confirmedIds, ["both"], "只有两轮都 confirmed 的才留在 confirmed");
  // 其余一律 unsure —— 包括「第二轮判 noise」的，绝不能落成 noise 绕过待确认队列。
  assert.deepEqual(out.noiseIds, []);
  assert.deepEqual(
    [...out.unsureIds].sort(),
    ["firstNoise", "firstUnsure", "flip", "secondMissing", "secondUnsure"].sort(),
  );
});

test("R3：非疑难子集沿用首轮判定，一个字都不改", () => {
  const first: DigestVerdictSets = {
    confirmedIds: ["keep"],
    noiseIds: ["drop"],
    unsureIds: ["queue"],
  };
  const out = applyTwoStageVerdicts(first, { confirmedIds: ["drop"], noiseIds: ["keep"], unsureIds: [] }, []);
  assert.deepEqual(out.confirmedIds, ["keep"]);
  assert.deepEqual(out.noiseIds, ["drop"]);
  assert.deepEqual(out.unsureIds, ["queue"]);
});

test("R3：第二轮对非疑难 id 的表态被忽略（不许越权改判）", () => {
  const first: DigestVerdictSets = { confirmedIds: ["keep"], noiseIds: [], unsureIds: [] };
  const out = applyTwoStageVerdicts(first, { confirmedIds: [], noiseIds: ["keep"], unsureIds: [] }, ["other"]);
  assert.deepEqual(out.confirmedIds, ["keep"]);
  assert.deepEqual(out.noiseIds, []);
});

// ---- 端到端 --------------------------------------------------------------

test("端到端：只对疑难子集发第二轮，两轮都 confirmed 才 confirmed", async () => {
  enableSecondStage();
  const items = [
    item(0, "我减了慧博"), // 非疑难（可解析）
    item(1, "宇信出掉吧"), // 疑难：confirmed 但解析不出
    item(2, "今天全清了"), // 非疑难：首轮 noise
    item(3, "格尔再减 刚6个点"), // 疑难：首轮 unsure
  ];
  const { caller, calls } = callerByPurpose({
    first: () => ok(verdict({ confirmedIds: ["m0", "m1"], noiseIds: ["m2"], unsureIds: ["m3"] })),
    arbitration: () => ok(verdict({ confirmedIds: ["m1", "m3"], noiseIds: [], unsureIds: [] })),
  });

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
  });

  assert.deepEqual(purposes(calls), [
    "channel_digest_intraday_channel",
    "channel_digest_intraday_arbitration",
  ]);
  // 第二轮只送疑难子集。
  const second = userContent(calls[1]);
  assert.match(second, /\[m1\]/);
  assert.match(second, /\[m3\]/);
  assert.doesNotMatch(second, /\[m0\]/);
  assert.doesNotMatch(second, /\[m2\]/);
  // 第二轮用首轮同一套提示词（不放宽）。
  assert.equal(systemPrompt(calls[1]), systemPrompt(calls[0]));
  assert.ok(systemPrompt(calls[0]).includes("**劝别人操作不算本人交易**"));

  assert.ok(outcome.summary);
  // m0 非疑难沿用首轮；m1 两轮都 confirmed；m2 保持 noise；
  // m3 首轮 unsure、第二轮 confirmed —— 不是「两轮都 confirmed」，进队列。
  assert.deepEqual([...outcome.summary.confirmedIds].sort(), ["m0", "m1"]);
  assert.deepEqual(outcome.summary.noiseIds, ["m2"]);
  assert.deepEqual(outcome.summary.unsureIds, ["m3"]);
  assert.deepEqual(outcome.summary.unreviewedIds, ["m3"]);
  assert.equal(outcome.arbitrationCalls, 1);
});

test("端到端：两轮不一致 → unsure（首轮 confirmed、第二轮 noise 也不落 noise）", async () => {
  enableSecondStage();
  const items = [item(0, "我减了慧博"), item(1, "宇信出掉吧")];
  const { caller } = callerByPurpose({
    first: () => ok(verdict({ confirmedIds: ["m0", "m1"], noiseIds: [], unsureIds: [] })),
    arbitration: () => ok(verdict({ confirmedIds: [], noiseIds: ["m1"], unsureIds: [] })),
  });

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
  });

  assert.ok(outcome.summary);
  assert.deepEqual(outcome.summary.confirmedIds, ["m0"]);
  assert.deepEqual(outcome.summary.noiseIds, []);
  assert.deepEqual(outcome.summary.unsureIds, ["m1"]);
});

test("端到端：第二轮失败 → 疑难条目保持 unsure，并记成第二轮失败", async () => {
  enableSecondStage();
  const items = [item(0, "我减了慧博"), item(1, "宇信出掉吧")];
  const { caller, calls } = callerByPurpose({
    first: () => ok(verdict({ confirmedIds: ["m0", "m1"], noiseIds: [], unsureIds: [] })),
    arbitration: () => failed("upstream 502"),
  });

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
  });

  assert.equal(calls.length, 2, "第二轮不重试：只发一次");
  assert.ok(outcome.summary);
  assert.deepEqual(outcome.summary.confirmedIds, ["m0"]);
  assert.deepEqual(outcome.summary.unsureIds, ["m1"]);
  const secondRoundFailure = outcome.batchFailures.find((failure) => failure.stage === "second_round");
  assert.ok(secondRoundFailure, "第二轮失败必须单独记一条");
  assert.equal(secondRoundFailure?.reason, "llm_failed");
  assert.deepEqual(secondRoundFailure?.ids, ["m1"]);
  assert.ok(describeBatchFailure(secondRoundFailure!).startsWith("第二轮仲裁批次失败"));
});

test("第二轮时间预算用尽：不发起调用，疑难条目保持 unsure", async () => {
  enableSecondStage();
  const items = [item(0, "我减了慧博"), item(1, "宇信出掉吧")];
  const { caller, calls } = callerByPurpose({
    first: () => ok(verdict({ confirmedIds: ["m0", "m1"], noiseIds: [], unsureIds: [] })),
  });

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    arbitrationDeadlineAt: Date.now() - 1,
  });

  assert.equal(calls.length, 1, "预算用尽后不发第二轮调用");
  assert.ok(outcome.summary);
  assert.deepEqual(outcome.summary.confirmedIds, ["m0"]);
  assert.deepEqual(outcome.summary.unsureIds, ["m1"]);
  const failure = outcome.batchFailures.find((entry) => entry.stage === "second_round");
  assert.equal(failure?.reason, "deadline_exceeded");
  assert.equal(failure?.llmCalls, 0);
});

test("整轮第二轮调用上限用尽：不再发第二轮，疑难条目保持 unsure", async () => {
  enableSecondStage();
  const items = [item(0, "我减了慧博"), item(1, "宇信出掉吧")];
  const { caller, calls } = callerByPurpose({
    first: () => ok(verdict({ confirmedIds: ["m0", "m1"], noiseIds: [], unsureIds: [] })),
  });

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    arbitrationBudget: { remaining: 0 },
  });

  assert.equal(calls.length, 1);
  assert.deepEqual(outcome.summary?.unsureIds, ["m1"]);
});

test("每频道第二轮调用数封顶：超出的疑难条目保持 unsure", async () => {
  const items = [
    item(0, "宇信出掉吧"),
    item(1, "格尔再减 刚6个点"),
    item(2, "今天全清了"),
  ];
  const { caller, calls } = callerByPurpose({
    first: () => ok(verdict({ confirmedIds: ["m0"], noiseIds: ["m2"], unsureIds: ["m1"] })),
    arbitration: () => ok(verdict({ confirmedIds: ["m0"], noiseIds: [], unsureIds: [] })),
  });

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    arbitrationBatchSize: 1,
    arbitrationMaxCalls: 1,
  });

  assert.equal(calls.length, 2, "首轮 1 次 + 第二轮 1 次（上限）");
  assert.ok(outcome.summary);
  // 第二轮只送了 m0；m1 没进第二轮 → 不是「两轮都 confirmed」→ unsure。
  assert.deepEqual(outcome.summary.confirmedIds, ["m0"]);
  assert.deepEqual(outcome.summary.noiseIds, ["m2"]);
  assert.deepEqual(outcome.summary.unsureIds, ["m1"]);
  assert.ok(outcome.warnings.some((warning) => warning.includes("第二轮仲裁调用上限")));
});

test("盘前计划不做第二轮仲裁", async () => {
  const items = [item(0, "明天打算买慧博"), item(1, "随便聊聊")];
  const { caller, calls } = callerByPurpose({
    first: () => ok(verdict({ confirmedIds: ["m0"], noiseIds: ["m1"], unsureIds: [] })),
  });

  const outcome = await summarizeChannelWithCoverage("plan", "ch_test", "测试频道", items, {
    callLLM: caller,
  });

  assert.deepEqual(purposes(calls), ["channel_digest_plan_channel"]);
  assert.equal(outcome.arbitrationCalls, 0);
  assert.deepEqual(outcome.summary?.confirmedIds, ["m0"]);
});

test("最终判定集合写进频道记录（confirmedIds / noiseIds / unsureIds）", () => {
  const summary: ChannelSummary = {
    channelId: "c1",
    channel: "甲",
    summary: "基调",
    points: ["要点"],
    confirmedIds: ["m0"],
    noiseIds: ["m2"],
    unsureIds: ["m1"],
    unreviewedIds: ["m1"],
    model: "deepseek-v4.1-flash",
    sourceCount: 3,
  };
  const records = buildChannelDigestRecords([summary], "2027-01-01T00:00:00.000Z", "2026-12-31");
  assert.equal(records.length, 1);
  assert.deepEqual(records[0].confirmedIds, ["m0"]);
  assert.deepEqual(records[0].noiseIds, ["m2"]);
  assert.deepEqual(records[0].unsureIds, ["m1"]);
  assert.deepEqual(records[0].unreviewedIds, ["m1"]);
});

test("失败面板文案区分首轮与第二轮", () => {
  const base = { reason: "llm_failed" as const, detail: "upstream 502", count: 2, ids: ["m1"], llmCalls: 1 };
  assert.ok(describeBatchFailure({ ...base }).startsWith("首轮批次失败"));
  assert.ok(describeBatchFailure({ ...base, stage: "first_round" }).startsWith("首轮批次失败"));
  assert.ok(describeBatchFailure({ ...base, stage: "second_round" }).startsWith("第二轮仲裁批次失败"));
});