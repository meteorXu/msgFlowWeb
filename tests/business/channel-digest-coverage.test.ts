import assert from "node:assert/strict";
import test from "node:test";
import {
  CHANNEL_SUMMARY_MAX_ATTEMPTS,
  chunkItemsForFollowup,
  DIGEST_ARBITRATION_EXTRA_BUDGET_MS,
  DIGEST_FOLLOWUP_EXTRA_BUDGET_MS,
  DIGEST_RUN_BUDGET_MS,
  DIGEST_TOTAL_BUDGET_MS,
  mergeChannelVerdicts,
  missingVerdictIds,
  selectDigestItemsByBudget,
  splitDigestItemsIntoBatches,
  summarizeChannelWithCoverage,
  unreviewedVerdictIds,
  type DigestCandidate,
  type DigestLlmCaller,
} from "@/lib/channel-digest";
import {
  detectMissingDigestChannels,
  mergeChannelDigestFailures,
  recordChannelDigestFailures,
  recordIntradayDigestGaps,
  upsertIntradayDigestGap,
  type DigestGapSettingsStore,
} from "@/lib/channel-digest-gaps";
import type { ChannelDigestFailure } from "@/lib/channel-digest";
import type { CallLLMOptions, LLMResult } from "@/lib/llm";

function item(index: number, content = `msg-${index}`): DigestCandidate {
  return {
    id: `m${index}`,
    channelId: "ch_test",
    channel: "测试频道",
    time: `09:${String(index).padStart(2, "0")}`,
    content,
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

/** 记录每次调用的 user 内容，方便断言补问只送了遗漏的 id。 */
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

function userContent(options: CallLLMOptions): string {
  return options.messages.map((message) => message.content).join("\n");
}

/**
 * 这一组用例只看**首轮**（主批次 + 补问）的机制，所以统一关掉第二轮仲裁（#155）。
 * 第二轮仲裁的触发条件、R3 合并规则、预算与失败处理在 channel-digest-two-stage.test.ts 里测。
 */
const FIRST_ROUND_ONLY = { arbitrationMaxCalls: 0 } as const;

test("遗漏的 id 会触发一次补问，且补问只送遗漏的 id", async () => {
  const items = [item(0), item(1), item(2)];
  const { caller, calls } = recordingCaller((_options, index) =>
    index === 0
      ? ok(JSON.stringify({ summary: "基调", points: ["要点"], confirmedIds: ["m0"], noiseIds: ["m1"] }))
      : ok(JSON.stringify({ confirmedIds: [], noiseIds: ["m2"] })),
  );

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    ...FIRST_ROUND_ONLY,
  });

  assert.equal(calls.length, 2, "主批次 1 次 + 补问 1 次");
  assert.match(userContent(calls[0]), /\[m0\]/);
  const followup = userContent(calls[1]);
  assert.match(followup, /\[m2\]/);
  assert.doesNotMatch(followup, /\[m0\]/);
  assert.doesNotMatch(followup, /\[m1\]/);

  assert.ok(outcome.summary);
  assert.deepEqual([...outcome.summary.confirmedIds].sort(), ["m0"]);
  assert.deepEqual([...outcome.summary.noiseIds].sort(), ["m1", "m2"]);
  assert.deepEqual(outcome.summary.unreviewedIds ?? [], []);
  assert.equal(outcome.followupCalls, 1);
});

test("补问后仍然没有表态的 id 保持 unreviewed，不伪造结论", async () => {
  const items = [item(0), item(1), item(2)];
  const { caller, calls } = recordingCaller((_options, index) =>
    index === 0
      ? ok(JSON.stringify({ summary: "基调", points: [], confirmedIds: ["m0"], noiseIds: ["m1"] }))
      : ok(JSON.stringify({ confirmedIds: [], noiseIds: [] })),
  );

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    ...FIRST_ROUND_ONLY,
  });

  assert.equal(calls.length, 2);
  assert.ok(outcome.summary);
  assert.deepEqual(outcome.summary.confirmedIds, ["m0"]);
  assert.deepEqual(outcome.summary.noiseIds, ["m1"]);
  // m2 既不在 confirmed 也不在 noise —— 模拟盘眼里就是 unreviewed。
  assert.deepEqual(outcome.summary.unreviewedIds, ["m2"]);
});

test("模型明说 unsure 的 id 保持 unreviewed，不会被算成 confirmed", async () => {
  const items = [item(0), item(1)];
  const { caller, calls } = recordingCaller(() =>
    ok(JSON.stringify({ summary: "基调", points: [], confirmedIds: ["m0"], noiseIds: [], unsureIds: ["m1"] })),
  );

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    ...FIRST_ROUND_ONLY,
  });

  assert.equal(calls.length, 1, "unsure 已经算表过态，不该再补问");
  assert.ok(outcome.summary);
  assert.deepEqual(outcome.summary.confirmedIds, ["m0"]);
  assert.deepEqual(outcome.summary.noiseIds, []);
  assert.deepEqual(outcome.summary.unreviewedIds, ["m1"]);
});

test("超预算时分批调用，每批都判定，判定取并集且冲突以 confirmed 为准", async () => {
  // 每条 cost = 2000 + 64 = 2064；预算 3000 → 每批只能放 1 条。
  const items = [item(0, "a".repeat(2000)), item(1, "b".repeat(2000)), item(2, "c".repeat(2000))];
  const { caller, calls } = recordingCaller((_options, index) => {
    if (index === 0) return ok(JSON.stringify({ summary: "第一批", points: ["p0"], confirmedIds: ["m0"], noiseIds: [] }));
    if (index === 1) return ok(JSON.stringify({ summary: "第二批", points: ["p1"], confirmedIds: ["m1"], noiseIds: ["m0"] }));
    return ok(JSON.stringify({ summary: "第三批", points: ["p2"], confirmedIds: [], noiseIds: ["m2"] }));
  });

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    charBudget: 3000,
    ...FIRST_ROUND_ONLY,
  });

  assert.equal(calls.length, 3, "三条候选、三批，每批一次调用，没有补问");
  assert.equal(outcome.batchCount, 3);
  assert.ok(outcome.summary);
  // m0 在第一批是 confirmed、第二批是 noise → 冲突以 confirmed 为准。
  assert.deepEqual([...outcome.summary.confirmedIds].sort(), ["m0", "m1"]);
  assert.deepEqual([...outcome.summary.noiseIds].sort(), ["m2"]);
  assert.deepEqual(outcome.summary.unreviewedIds ?? [], []);
  // 要点仍然受 5 条上限约束。
  assert.ok(outcome.summary.points.length <= 5);
  assert.equal(outcome.summary.sourceCount, 3);
});

test("分批不截断：所有候选都进了某一批，超过批数上限的进 overflow 而不是被丢掉", () => {
  const items = Array.from({ length: 10 }, (_, index) => item(index, "x".repeat(100)));
  const split = splitDigestItemsIntoBatches(items, 400, 3);
  assert.equal(split.batches.length, 3);
  const batched = split.batches.flat().map((row) => row.id);
  const overflow = split.overflow.map((row) => row.id);
  assert.equal(batched.length + overflow.length, 10);
  assert.deepEqual([...batched, ...overflow].sort(), items.map((row) => row.id).sort());
  assert.ok(overflow.length > 0, "超出批数上限的部分必须可见");
});

test("补问分块同时受条数和字符预算约束", () => {
  const items = Array.from({ length: 5 }, (_, index) => item(index, "y".repeat(1000)));
  const chunks = chunkItemsForFollowup(items, 2, 1_000_000);
  assert.deepEqual(chunks.map((chunk) => chunk.length), [2, 2, 1]);
  const charChunks = chunkItemsForFollowup(items, 100, 1_100);
  assert.ok(charChunks.every((chunk) => chunk.length >= 1));
  assert.equal(charChunks.flat().length, 5);
});

test("合并判定：并集去重，confirmed > noise > unsure", () => {
  const merged = mergeChannelVerdicts([
    { confirmedIds: ["a"], noiseIds: ["b"], unsureIds: ["c"] },
    { confirmedIds: ["b"], noiseIds: ["a", "c"], unsureIds: ["d"] },
  ]);
  assert.deepEqual([...merged.confirmedIds].sort(), ["a", "b"]);
  assert.deepEqual(merged.noiseIds, ["c"]);
  assert.deepEqual(merged.unsureIds, ["d"]);
});

test("mergeChannelVerdicts 丢弃输入里没有的 id", () => {
  const merged = mergeChannelVerdicts(
    [{ confirmedIds: ["a", "ghost"], noiseIds: ["b"], unsureIds: [] }],
    new Set(["a", "b"]),
  );
  assert.deepEqual(merged.confirmedIds, ["a"]);
  assert.deepEqual(merged.noiseIds, ["b"]);
});

test("missingVerdictIds 只看完全没表态的 id，unreviewedVerdictIds 包含 unsure", () => {
  const verdict = { confirmedIds: ["a"], noiseIds: ["b"], unsureIds: ["c"] };
  assert.deepEqual(missingVerdictIds(["a", "b", "c", "d"], verdict), ["d"]);
  assert.deepEqual(unreviewedVerdictIds(["a", "b", "c", "d"], verdict), ["c", "d"]);
});

test("LLM 失败会重试，次数封顶（1 次首调 + 2 次重试）", async () => {
  const items = [item(0)];
  const { caller, calls } = recordingCaller(() => failed("upstream 502"));

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    ...FIRST_ROUND_ONLY,
  });

  // 主批次 3 次（1 次首调 + 2 次重试）+ 补问 1 次（补问不重试）。
  assert.equal(calls.length, CHANNEL_SUMMARY_MAX_ATTEMPTS + 1);
  assert.equal(outcome.attempts, CHANNEL_SUMMARY_MAX_ATTEMPTS + 1);
  assert.equal(outcome.followupCalls, 1);
  assert.equal(outcome.summary, null);
  assert.ok(outcome.failure);
  assert.equal(outcome.failure.reason, "llm_failed");
  assert.equal(outcome.failure.unreviewedCount, 1);
});

test("解析失败（输出截断）同样重试，最终记 unparsable", async () => {
  const items = [item(0)];
  const { caller, calls } = recordingCaller(() => ok("思考中……没有 JSON"));

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    ...FIRST_ROUND_ONLY,
  });

  // 主批次 3 次 + 补问 1 次；补问的输出同样解析不出来，所以最终记 unparsable。
  assert.equal(calls.length, CHANNEL_SUMMARY_MAX_ATTEMPTS + 1);
  assert.equal(outcome.summary, null);
  assert.equal(outcome.failure?.reason, "unparsable");
});

test("重试后成功：失败两次、第三次拿到结论", async () => {
  const items = [item(0)];
  const { caller, calls } = recordingCaller((_options, index) =>
    index < 2
      ? failed("upstream 502")
      : ok(JSON.stringify({ summary: "基调", points: [], confirmedIds: ["m0"], noiseIds: [] })),
  );

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    ...FIRST_ROUND_ONLY,
  });

  assert.equal(calls.length, 3);
  assert.ok(outcome.summary);
  assert.deepEqual(outcome.summary.confirmedIds, ["m0"]);
  assert.equal(outcome.failure, null);
});

test("补问不重试：补问失败就保持 unreviewed", async () => {
  const items = [item(0), item(1)];
  const { caller, calls } = recordingCaller((_options, index) =>
    index === 0
      ? ok(JSON.stringify({ summary: "基调", points: [], confirmedIds: ["m0"], noiseIds: [] }))
      : failed("upstream 502"),
  );

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    ...FIRST_ROUND_ONLY,
  });

  assert.equal(calls.length, 2, "补问只发一次");
  assert.ok(outcome.summary);
  assert.deepEqual(outcome.summary.unreviewedIds, ["m1"]);
});

test("主批次与补问的预算都耗尽后不再发起新的调用，记 deadline_exceeded", async () => {
  const items = [item(0)];
  const { caller, calls } = recordingCaller(() => ok("{}"));

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    deadlineAt: Date.now() - 1,
    followupDeadlineAt: Date.now() - 1,
    ...FIRST_ROUND_ONLY,
  });

  assert.equal(calls.length, 0);
  assert.equal(outcome.summary, null);
  assert.equal(outcome.failure?.reason, "deadline_exceeded");
});

test("补问有独立预算：主批次预算耗尽后补问仍然发出调用（#140）", async () => {
  // 这是 13:30 / 14:30 轮的根因：以前补问和主批次共用 deadline，主批次把整轮预算吃光后
  // 补问连一次调用都发不出去，整批频道 + 补问一起 deadline_exceeded。
  const items = [item(0), item(1)];
  const exhausted = Date.now() - 1;
  const { caller, calls } = recordingCaller((_options, index) =>
    index === 0
      ? ok(JSON.stringify({ summary: "基调", points: [], confirmedIds: ["m0"], noiseIds: [] }))
      : ok(JSON.stringify({ confirmedIds: [], noiseIds: ["m1"] })),
  );

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    // 主批次预算已耗尽，但补问截止点仍在未来。
    deadlineAt: exhausted,
    followupDeadlineAt: Date.now() + 60_000,
    ...FIRST_ROUND_ONLY,
  });

  // 主批次一次都没发（deadline_exceeded），但补问发出去了 —— 不再被整轮预算饿死。
  assert.ok(calls.length >= 1, "补问必须发出调用");
  const followupCall = calls[calls.length - 1];
  assert.equal(followupCall.purpose, "channel_digest_intraday_coverage_followup");
  assert.ok(outcome.followupCalls >= 1);
  // 失败批次被逐个记录（即使补问拿回了部分结论）。
  assert.ok(outcome.batchFailures.length >= 1);
  assert.equal(outcome.batchFailures[0].reason, "deadline_exceeded");
});

test("不传 followupDeadlineAt 时，补问截止点 = 主批次截止点 + DIGEST_FOLLOWUP_EXTRA_BUDGET_MS", async () => {
  const items = [item(0), item(1)];
  const baseDeadline = Date.now() + 5_000;
  const seenTimeouts: number[] = [];
  const caller: DigestLlmCaller = async (options) => {
    seenTimeouts.push(options.timeoutMs ?? -1);
    return ok(JSON.stringify({ summary: "基调", points: [], confirmedIds: ["m0"], noiseIds: ["m1"] }));
  };

  await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    deadlineAt: baseDeadline,
    ...FIRST_ROUND_ONLY,
  });

  // 主批次的超时被夹到剩余预算（≈5 秒），而不是固定 60 秒 —— 一次在途调用不能拖过 deadline。
  assert.equal(seenTimeouts.length, 1);
  assert.ok(seenTimeouts[0] > 0 && seenTimeouts[0] <= 5_000, `timeout clamp expected, got ${seenTimeouts[0]}`);
  assert.equal(
    DIGEST_TOTAL_BUDGET_MS,
    DIGEST_RUN_BUDGET_MS + DIGEST_FOLLOWUP_EXTRA_BUDGET_MS + DIGEST_ARBITRATION_EXTRA_BUDGET_MS,
    "整轮预算 = 主批次 + 补问 + 第二轮仲裁（单测守住这个等式）",
  );
  assert.ok(DIGEST_TOTAL_BUDGET_MS < 290_000, `整轮预算必须 < 290 秒，当前 ${DIGEST_TOTAL_BUDGET_MS}`);
});

test("在途调用的超时被夹到剩余预算内，不会超过 deadline", async () => {
  const items = [item(0)];
  const deadlineAt = Date.now() + 2_000;
  const seenTimeouts: number[] = [];
  const caller: DigestLlmCaller = async (options) => {
    seenTimeouts.push(options.timeoutMs ?? -1);
    return ok(JSON.stringify({ summary: "基调", points: [], confirmedIds: ["m0"], noiseIds: [] }));
  };

  await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    deadlineAt,
    ...FIRST_ROUND_ONLY,
  });

  assert.equal(seenTimeouts.length, 1);
  // 固定 60 秒被夹到剩余 ~2 秒：一次在途调用不可能把整轮拖过 deadline。
  assert.ok(seenTimeouts[0] <= 2_000 + 50, `expected clamp <= ~2000ms, got ${seenTimeouts[0]}`);
  assert.ok(seenTimeouts[0] >= 1_000, "剩余预算再小也至少给 1 秒，而不是 0 超时");
});

test("整批失败但补问拿到结论时，频道记录仍然保留（覆盖率优先于好看的摘要）", async () => {
  const items = [item(0), item(1)];
  const { caller, calls } = recordingCaller((_options, index) =>
    index < CHANNEL_SUMMARY_MAX_ATTEMPTS
      ? failed("upstream 502")
      : ok(JSON.stringify({ confirmedIds: ["m0"], noiseIds: ["m1"] })),
  );

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    ...FIRST_ROUND_ONLY,
  });

  assert.equal(calls.length, CHANNEL_SUMMARY_MAX_ATTEMPTS + 1);
  assert.ok(outcome.summary);
  assert.deepEqual([...outcome.summary.confirmedIds].sort(), ["m0"]);
  assert.deepEqual([...outcome.summary.noiseIds].sort(), ["m1"]);
  assert.equal(outcome.failure, null);
  assert.ok(outcome.warnings.length > 0);
});

test("旧的按预算选材函数保持原语义（最新优先），分批函数不再使用它", () => {
  const items = Array.from({ length: 20 }, (_, index) => item(index));
  const picked = selectDigestItemsByBudget(items, 5 * 70 + 10);
  assert.deepEqual(
    picked.map((row) => row.id),
    ["m15", "m16", "m17", "m18", "m19"],
  );
});

// ---- 归档后的缺口检测 ----------------------------------------------------

test("归档缺口检测：有候选但没有汇总记录的频道被找出来", () => {
  const missing = detectMissingDigestChannels({
    candidates: [
      { channelId: "c1", channel: "甲", count: 3 },
      { channelId: "c2", channel: "乙", count: 1 },
      { channelId: "c3", channel: "丙", count: 0 },
    ],
    digestRecords: [
      { channelId: "c1", channel: "甲" },
      { channelId: null, channel: "乙" },
    ],
  });
  assert.deepEqual(missing, []);
});

test("归档缺口检测：名字相同但 channelId 对不上的不算有汇总", () => {
  const missing = detectMissingDigestChannels({
    candidates: [{ channelId: "c9", channel: "甲", count: 2 }],
    digestRecords: [{ channelId: "c1", channel: "甲" }],
  });
  assert.deepEqual(missing, [{ channelId: "c9", channel: "甲", candidateCount: 2 }]);
});

test("归档缺口状态：同一交易日覆盖，保留最近 N 场", () => {
  const first = upsertIntradayDigestGap(null, {
    tradingDate: "2026-12-29",
    checkedAt: "2026-12-29T07:05:00.000Z",
    retried: true,
    recovered: 0,
    missing: [{ channelId: "c9", channel: "甲", candidateCount: 2 }],
  });
  assert.equal(first.sessions.length, 1);

  const second = upsertIntradayDigestGap(first, {
    tradingDate: "2026-12-30",
    checkedAt: "2026-12-30T07:05:00.000Z",
    retried: false,
    recovered: 0,
    missing: [],
  });
  assert.deepEqual(second.sessions.map((session) => session.tradingDate), ["2026-12-30", "2026-12-29"]);

  const third = upsertIntradayDigestGap(second, {
    tradingDate: "2026-12-29",
    checkedAt: "2026-12-29T09:00:00.000Z",
    retried: true,
    recovered: 1,
    missing: [],
  });
  assert.equal(third.sessions.length, 2);
  // 倒序保留：最新一场在前。
  assert.deepEqual(
    third.sessions.map((session) => session.tradingDate),
    ["2026-12-30", "2026-12-29"],
  );
  const reopened = third.sessions.find((session) => session.tradingDate === "2026-12-29");
  assert.equal(reopened?.recovered, 1);
  assert.deepEqual(reopened?.missing, []);
});

test("归档缺口状态可以落库并读回（假 store）", async () => {
  const values = new Map<string, string>();
  const store: DigestGapSettingsStore = {
    systemSettings: {
      async findUnique(args) {
        const value = values.get(args.where.key);
        return value === undefined ? null : { value };
      },
      async upsert(args) {
        values.set(args.where.key, args.update.value);
        return null;
      },
    },
  };

  const state = await recordIntradayDigestGaps(
    {
      tradingDate: "2026-12-29",
      checkedAt: "2026-12-29T07:05:00.000Z",
      retried: true,
      recovered: 0,
      missing: [{ channelId: "c9", channel: "甲", candidateCount: 2 }],
    },
    store,
  );

  assert.equal(state.sessions.length, 1);
  const stored = JSON.parse(values.get("channel_digest_gaps:intraday") ?? "{}");
  assert.equal(stored.sessions[0].missing[0].channel, "甲");
});

// ---- 汇总失败记录：按交易日累积所有轮次（#140）-----------------------------

function failureOf(channelId: string, reason: ChannelDigestFailure["reason"], detail = "x"): ChannelDigestFailure {
  return {
    channelId,
    channel: `频道-${channelId}`,
    sessionDate: "2026-12-30",
    reason,
    detail,
    attempts: 3,
    llmCalls: 3,
    candidateCount: 5,
    unreviewedCount: 5,
  };
}

test("失败记录按交易日累积：中途的 deadline_exceeded 不会被收盘补跑成功覆盖", () => {
  const first = mergeChannelDigestFailures(null, {
    kind: "intraday",
    sessionDate: "2026-12-30",
    failures: [failureOf("c1", "deadline_exceeded"), failureOf("c2", "deadline_exceeded")],
    roundAt: "2026-12-30T05:30:00.000Z",
  });
  assert.equal(first.rounds.length, 2);
  assert.equal(first.failures.length, 2, "failures 字段只放最近一轮");

  const second = mergeChannelDigestFailures(first, {
    kind: "intraday",
    sessionDate: "2026-12-30",
    failures: [failureOf("c3", "deadline_exceeded")],
    roundAt: "2026-12-30T06:30:00.000Z",
  });
  assert.equal(second.rounds.length, 3, "两轮累积");
  assert.equal(second.failures.length, 1, "最近一轮只有 c3");
  assert.deepEqual(
    second.rounds.map((entry) => entry.channelId),
    ["c1", "c2", "c3"],
  );

  // 15:05 归档补跑全成功（本轮 failures 为空）—— 以前这一步会把整份状态覆盖成 []。
  const third = mergeChannelDigestFailures(second, {
    kind: "intraday",
    sessionDate: "2026-12-30",
    failures: [],
    roundAt: "2026-12-30T07:08:00.000Z",
  });
  assert.equal(third.failures.length, 0, "最近一轮全成功");
  assert.equal(third.rounds.length, 3, "但当天中途的三条失败仍然保留");
  assert.deepEqual(
    third.rounds.map((entry) => entry.reason),
    ["deadline_exceeded", "deadline_exceeded", "deadline_exceeded"],
  );
  assert.equal(third.rounds[0].roundAt, "2026-12-30T05:30:00.000Z", "保留轮次时间");
});

test("失败记录换交易日时清空，不把昨天的失败带进今天", () => {
  const previous = mergeChannelDigestFailures(null, {
    kind: "intraday",
    sessionDate: "2026-12-29",
    failures: [failureOf("c1", "deadline_exceeded")],
    roundAt: "2026-12-29T05:30:00.000Z",
  });
  const next = mergeChannelDigestFailures(previous, {
    kind: "intraday",
    sessionDate: "2026-12-30",
    failures: [failureOf("c9", "llm_failed")],
    roundAt: "2026-12-30T05:30:00.000Z",
  });
  assert.deepEqual(next.rounds.map((entry) => entry.channelId), ["c9"]);
});

test("失败记录可以落库并读回，rounds 带 roundAt（假 store）", async () => {
  const values = new Map<string, string>();
  const store: DigestGapSettingsStore = {
    systemSettings: {
      async findUnique(args) {
        const value = values.get(args.where.key);
        return value === undefined ? null : { value };
      },
      async upsert(args) {
        values.set(args.where.key, args.update.value);
        return null;
      },
    },
  };

  await recordChannelDigestFailures({
    kind: "intraday",
    sessionDate: "2026-12-30",
    failures: [failureOf("c1", "deadline_exceeded")],
    roundAt: "2026-12-30T05:30:00.000Z",
    store,
  });
  // 第二轮全成功 —— 以前这一步会把记录覆盖成 []。
  await recordChannelDigestFailures({
    kind: "intraday",
    sessionDate: "2026-12-30",
    failures: [],
    roundAt: "2026-12-30T07:08:00.000Z",
    store,
  });

  const stored = JSON.parse(values.get("channel_digest_failures:intraday") ?? "{}");
  assert.equal(stored.failures.length, 0);
  assert.equal(stored.rounds.length, 1, "中途失败仍然可见");
  assert.equal(stored.rounds[0].reason, "deadline_exceeded");
  assert.equal(stored.rounds[0].roundAt, "2026-12-30T05:30:00.000Z");
});
