import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRuleLayerHint,
  isContentModerationRejection,
  summarizeChannelWithCoverage,
  type DigestCandidate,
  type DigestLlmCaller,
} from "@/lib/channel-digest";
import type { CallLLMOptions, LLMResult } from "@/lib/llm";

/**
 * 确认层（盘中摘要）判读标准的回归测试。
 *
 * 2026-12-31 生产只读核对发现两类误判：计划/意图语气、劝他人操作被当成 confirmed。
 * 修法只改盘中提示词（主流程与补问共用同一套规则数组），盘前计划提示词不动。
 */

function item(index: number, content = `msg-${index}`, ruleHint?: string): DigestCandidate {
  return {
    id: `m${index}`,
    channelId: "ch_test",
    channel: "测试频道",
    time: `09:${String(index).padStart(2, "0")}`,
    content,
    ...(ruleHint ? { ruleHint } : {}),
  };
}

function rejected(error: string, model = "fake-model"): LLMResult {
  return { ok: false, error, model, latencyMs: 1, provider: "openai" };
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

function recordingCaller(
  responses: (call: CallLLMOptions, index: number) => LLMResult | Promise<LLMResult>,
): { caller: DigestLlmCaller; calls: CallLLMOptions[] } {
  const calls: CallLLMOptions[] = [];
  const caller: DigestLlmCaller = async (options) => {
    const index = calls.length;
    calls.push(options);
    return responses(options, index);
  };
  return { caller, calls };
}

function systemPrompt(options: CallLLMOptions): string {
  return options.messages.find((message) => message.role === "system")?.content ?? "";
}

function userContent(options: CallLLMOptions): string {
  return options.messages.map((message) => message.content).join("\n");
}

/** 只看 user 消息：系统提示词里本来就有「规则层参考」这四个字，不能拿来判断有没有带参考行。 */
function userMessage(options: CallLLMOptions): string {
  return options.messages.find((message) => message.role === "user")?.content ?? "";
}

async function capturePrompts(kind: "intraday" | "plan") {
  const items = [item(0), item(1), item(2)];
  const { caller, calls } = recordingCaller((_options, index) =>
    index === 0
      ? ok(JSON.stringify({ summary: "基调", points: ["要点"], confirmedIds: ["m0"], noiseIds: ["m1"] }))
      : ok(JSON.stringify({ confirmedIds: [], noiseIds: ["m2"] })),
  );
  await summarizeChannelWithCoverage(kind, "ch_test", "测试频道", items, {
    callLLM: caller,
    // 这组用例只看首轮 + 补问的提示词；第二轮仲裁在 channel-digest-two-stage.test.ts 里测。
    arbitrationMaxCalls: 0,
  });
  assert.equal(calls.length, 2, "主批次 1 次 + 补问 1 次");
  return { main: systemPrompt(calls[0]), followup: systemPrompt(calls[1]), calls };
}

/** 盘中主流程与补问必须共用的规则标题。 */
const REQUIRED_RULE_HEADINGS = [
  "**判定标准从严**",
  "**计划/意图/命令不算已执行**",
  "**劝别人操作不算本人交易**",
  "**标的不是个股就不算具体标的**",
  "**没有具体标的就不算交易动作**",
  "**唯一例外——本人已执行的整本清仓/空仓**",
  "**全覆盖硬性要求**",
  "**规则层参考提示只作参考**",
];

const PLAN_TONE_EXAMPLES = ["必须卖", "打算卖", "准备卖", "要卖", "会卖", "考虑卖", "想买回去"];
const OTHER_DIRECTED_EXAMPLES = ["仓位重的减哈", "你减点", "大家减", "可以减"];
const SELF_EXECUTED_EXAMPLES = ["我减了", "已减", "减了"];
const NON_STOCK_EXAMPLES = ["新能源基金", "科技基金", "半导体板块", "AI方向", "我的组合"];

test("盘中主流程与补问共用同一套判定标准（三条新规则都在）", async () => {
  const { main, followup } = await capturePrompts("intraday");
  for (const heading of REQUIRED_RULE_HEADINGS) {
    assert.ok(main.includes(heading), `主流程缺规则：${heading}`);
    assert.ok(followup.includes(heading), `补问缺规则：${heading}`);
  }
  assert.ok(
    followup.includes("判定标准和主流程**完全一样，不许放宽**"),
    "补问必须写明与主流程同一标准、不许放宽",
  );
});

test("计划语气、劝他人、基金/板块标的的例子都写进盘中提示词", async () => {
  const { main, followup } = await capturePrompts("intraday");
  for (const example of [
    ...PLAN_TONE_EXAMPLES,
    ...OTHER_DIRECTED_EXAMPLES,
    ...SELF_EXECUTED_EXAMPLES,
    ...NON_STOCK_EXAMPLES,
  ]) {
    assert.ok(main.includes(example), `主流程缺例子：${example}`);
    assert.ok(followup.includes(example), `补问缺例子：${example}`);
  }
});

test("三条新规则都明确写「不进 confirmedIds」", async () => {
  const { main, followup } = await capturePrompts("intraday");
  for (const prompt of [main, followup]) {
    for (const heading of [
      "**计划/意图/命令不算已执行**",
      "**劝别人操作不算本人交易**",
      "**标的不是个股就不算具体标的**",
    ]) {
      const line = prompt.split("\n").find((row) => row.includes(heading));
      assert.ok(line, `找不到规则行：${heading}`);
      assert.match(line, /noiseIds/, `${heading} 必须指向 noiseIds`);
      assert.match(line, /confirmedIds/, `${heading} 必须提到 confirmedIds`);
    }
  }
  // 命令式语气优先于句尾的「了」——「必须卖了」仍然不是成交。
  assert.ok(main.includes("命令式语气优先于句尾的「了」"));
  assert.ok(followup.includes("命令式语气优先于句尾的「了」"));
});

test("本人已执行的整本清仓/空仓例外与从严兜底都保留", async () => {
  const { main, followup } = await capturePrompts("intraday");
  for (const prompt of [main, followup]) {
    assert.ok(prompt.includes("**唯一例外——本人已执行的整本清仓/空仓**"));
    assert.ok(prompt.includes("我清仓了"));
    // 例外只对「本人已执行」成立，条件句/计划/劝别人一律不算。
    assert.ok(prompt.includes("劝别人操作（建议你清仓）"));
    assert.ok(prompt.includes("未来计划（明天打算清仓）"));
    assert.ok(prompt.includes("不要猜"));
    assert.ok(prompt.includes("不要为了凑覆盖率把含糊的消息判成 confirmedIds"));
  }
});

test("盘前计划提示词不受影响（不含三条盘中新规则）", async () => {
  const { main, followup } = await capturePrompts("plan");
  for (const prompt of [main, followup]) {
    for (const heading of [
      "**计划/意图/命令不算已执行**",
      "**劝别人操作不算本人交易**",
      "**标的不是个股就不算具体标的**",
      "**规则层参考提示只作参考**",
    ]) {
      assert.ok(!prompt.includes(heading), `盘前计划提示词不该出现：${heading}`);
    }
  }
  // 盘前计划本来就要识别「打算」，原有规则原样保留。
  assert.ok(main.includes("**没有具体标的就不算计划**"));
  assert.ok(main.includes("**真正的次日计划**"));
  assert.ok(followup.includes("判定标准和主流程**完全一样，不许放宽**"));
});

test("规则层参考只进盘中候选，不进盘前计划", async () => {
  const items = [item(0, "我减了慧博", "动作词：卖出「减」"), item(1), item(2)];
  const intraday = recordingCaller((_options, index) =>
    index === 0
      ? ok(JSON.stringify({ summary: "基调", points: [], confirmedIds: ["m0"], noiseIds: ["m1"] }))
      : ok(JSON.stringify({ confirmedIds: [], noiseIds: ["m2"] })),
  );
  await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: intraday.caller,
  });
  assert.match(userContent(intraday.calls[0]), /（规则层参考：动作词：卖出「减」）/);

  const plan = recordingCaller((_options, index) =>
    index === 0
      ? ok(JSON.stringify({ summary: "基调", points: [], confirmedIds: ["m0"], noiseIds: ["m1"] }))
      : ok(JSON.stringify({ confirmedIds: [], noiseIds: ["m2"] })),
  );
  await summarizeChannelWithCoverage("plan", "ch_test", "测试频道", items, { callLLM: plan.caller });
  assert.ok(!userContent(plan.calls[0]).includes("规则层参考"));
});

test("规则层参考不替代模型判断：模型判 confirmed 时代码不改判", async () => {
  const items = [item(0, "我减了慧博", "动作词：卖出「减」；动作片段含计划/意图语气"), item(1)];
  const { caller } = recordingCaller(() =>
    ok(JSON.stringify({ summary: "基调", points: [], confirmedIds: ["m0"], noiseIds: ["m1"] })),
  );
  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
  });
  assert.ok(outcome.summary);
  assert.deepEqual(outcome.summary.confirmedIds, ["m0"]);
  assert.deepEqual(outcome.summary.noiseIds, ["m1"]);
});

test("劝他人规则只按明确指向他人的措辞触发，句尾语气词不算（O1/O3 正反例写进提示词）", async () => {
  const { main, followup } = await capturePrompts("intraday");
  for (const prompt of [main, followup]) {
    const line = prompt
      .split("\n")
      .find((row) => row.includes("**劝别人操作不算本人交易**"));
    assert.ok(line, "找不到劝他人规则行");
    // 触发条件收窄成「明确指向他人/听众」的措辞。
    for (const trigger of [
      "你/你们/大家/各位/仓位重的/重的/拿不住的/自己看着办",
      "可以…的",
    ]) {
      assert.ok(line.includes(trigger), `缺触发措辞：${trigger}`);
    }
    // 「吧/哈/减哈」这类建议语气词明确**不是**触发条件。
    assert.ok(line.includes("句尾的建议语气词本身不是触发条件"));
    assert.ok(line.includes("「吧」「哈」「减哈」这类语气词不说明动作指向谁"));
    // owner 裁定：O1 = signal（正例），O3 = noise（反例），两条都必须写进提示词。
    assert.ok(line.includes("正例（判 confirmedIds）：「宇信出掉吧」"), "O1 正例缺失");
    assert.ok(
      line.includes("反例（判 noiseIds）：「目前格尔减仓过2次 天融信还是没动，但是仓位重的减哈」"),
      "O3 反例缺失",
    );
    // 「建议/不妨」不再当独立触发词。
    assert.ok(!line.includes("建议/不妨"), "劝他人规则不该再把建议类词当独立触发条件");
  }
});

test("O2（计划语气买回基金）在盘中提示词里仍然是不进 confirmedIds 的反例", async () => {
  const { main, followup } = await capturePrompts("intraday");
  for (const prompt of [main, followup]) {
    const line = prompt
      .split("\n")
      .find((row) => row.includes("**计划/意图/命令不算已执行**"));
    assert.ok(line, "找不到计划语气规则行");
    assert.ok(line.includes("这两次必须卖了科技买回去"), "O2 的例子必须在提示词里");
    assert.match(line, /绝不能进 confirmedIds/);
  }
});

test("带规则层参考行的请求被 400 / 内容审核拒绝时，自动去掉参考行重试一次", async () => {
  const items = [
    item(0, "我减了慧博", "动作词：卖出「减」"),
    item(1, "宇信出掉吧", "动作词：卖出「出掉」"),
  ];
  const moderation = 'HTTP 400: {"error":{"message":"Inappropriate input/output rejected for security reasons"}}';
  const { caller, calls } = recordingCaller((options, index) => {
    if (index === 0) {
      assert.match(userMessage(options), /（规则层参考：/, "第一次必须带规则层参考行");
      return rejected(moderation);
    }
    assert.ok(
      !userMessage(options).includes("（规则层参考："),
      "降级重试必须去掉规则层参考行",
    );
    return ok(JSON.stringify({ summary: "基调", points: [], confirmedIds: ["m0"], noiseIds: ["m1"] }));
  });

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    arbitrationMaxCalls: 0,
  });

  assert.equal(calls.length, 2, "带 hint 1 次 + 去掉 hint 重试 1 次");
  assert.ok(outcome.summary);
  assert.deepEqual(outcome.summary.confirmedIds, ["m0"]);
  assert.deepEqual(outcome.summary.noiseIds, ["m1"]);
  assert.ok(
    outcome.warnings.some((warning) => warning.includes("已去掉参考行重试一次")),
    "降级必须留痕",
  );
  assert.equal(outcome.llmCalls, 2, "降级那一次也算进调用台账");
});

test("降级后仍然失败：走现有失败路径并记原因（不无限重试）", async () => {
  const items = [item(0, "我减了慧博", "动作词：卖出「减」")];
  const moderation = 'HTTP 400: {"error":{"message":"Inappropriate input/output rejected for security reasons"}}';
  const { caller, calls } = recordingCaller(() => rejected(moderation));

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    followupMaxCalls: 0,
    arbitrationMaxCalls: 0,
  });

  // 首调带 hint（1 次）+ 降级（1 次）+ 之后两次重试都发不带 hint 的版本 = 4 次。
  assert.equal(calls.length, 4);
  assert.equal(outcome.summary, null);
  assert.equal(outcome.failure?.reason, "llm_failed");
  assert.ok(
    outcome.failure?.detail.includes("已去掉规则层参考行重试一次"),
    "失败原因里必须写明已经降级过",
  );
});

test("没有规则层参考行的请求不做降级重试", async () => {
  const items = [item(0), item(1)];
  const { caller, calls } = recordingCaller(() =>
    rejected('HTTP 400: {"error":{"message":"Inappropriate input/output rejected for security reasons"}}'),
  );
  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    followupMaxCalls: 0,
    arbitrationMaxCalls: 0,
  });
  assert.equal(calls.length, 3, "不带 hint 时 400 就是普通失败：1 次首调 + 2 次重试");
  assert.equal(outcome.summary, null);
});

test("isContentModerationRejection 只认 400 / 内容审核类错误", () => {
  assert.equal(
    isContentModerationRejection('HTTP 400: {"error":{"message":"Inappropriate input/output rejected for security reasons"}}'),
    true,
  );
  assert.equal(isContentModerationRejection("HTTP 400: bad request"), true);
  assert.equal(isContentModerationRejection("upstream 502"), false);
  assert.equal(isContentModerationRejection("timeout"), false);
});

test("buildRuleLayerHint：本人已执行的动作只给动作词，不给任何风险提示", () => {
  for (const content of ["我减了慧博", "格尔再减 刚6个点", "慧博我减了一半"]) {
    const hint = buildRuleLayerHint(content, { channelName: "测试频道" });
    assert.match(hint, /动作词：/);
    assert.ok(!hint.includes("计划/意图语气"), `不该报计划语气：${content}`);
    assert.ok(!hint.includes("条件句"), `不该报条件句：${content}`);
    assert.ok(!hint.includes("疑问句"), `不该报疑问句：${content}`);
  }
});

test("buildRuleLayerHint：规则层没定位到买卖动作时一个字都不给", () => {
  assert.equal(buildRuleLayerHint(""), "");
  assert.equal(buildRuleLayerHint("   "), "");
  // 规则层把条件/计划/提问判成 plan/review，根本不进摘要候选 —— 不给负面提示。
  assert.equal(buildRuleLayerHint("如果跌破就清仓", { channelName: "测试频道" }), "");
  assert.equal(buildRuleLayerHint("要不要减仓慧博？", { channelName: "测试频道" }), "");
  assert.equal(buildRuleLayerHint("今天天气不错", { channelName: "测试频道" }), "");
});

test("buildRuleLayerHint：规则层判定为条件句时给出参考提示", () => {
  const hint = buildRuleLayerHint(
    "三天一个小周期今天分歧应该还是低吸买点， 低吸的话应该还是电科最稳，强更强会关注吉大正元跟东方海洋",
    { channelName: "股海听桥" },
  );
  assert.match(hint, /动作片段含条件句/);
});
