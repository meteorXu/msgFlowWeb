import assert from "node:assert/strict";
import test from "node:test";
import {
  CHANNEL_SUMMARY_MAX_ATTEMPTS,
  chunkItemsForFollowup,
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
  recordIntradayDigestGaps,
  upsertIntradayDigestGap,
  type DigestGapSettingsStore,
} from "@/lib/channel-digest-gaps";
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

test("遗漏的 id 会触发一次补问，且补问只送遗漏的 id", async () => {
  const items = [item(0), item(1), item(2)];
  const { caller, calls } = recordingCaller((_options, index) =>
    index === 0
      ? ok(JSON.stringify({ summary: "基调", points: ["要点"], confirmedIds: ["m0"], noiseIds: ["m1"] }))
      : ok(JSON.stringify({ confirmedIds: [], noiseIds: ["m2"] })),
  );

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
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
  });

  assert.equal(calls.length, 2, "补问只发一次");
  assert.ok(outcome.summary);
  assert.deepEqual(outcome.summary.unreviewedIds, ["m1"]);
});

test("时间预算用尽后不再发起新的调用，记 deadline_exceeded", async () => {
  const items = [item(0)];
  const { caller, calls } = recordingCaller(() => ok("{}"));

  const outcome = await summarizeChannelWithCoverage("intraday", "ch_test", "测试频道", items, {
    callLLM: caller,
    deadlineAt: Date.now() - 1,
  });

  assert.equal(calls.length, 0);
  assert.equal(outcome.summary, null);
  assert.equal(outcome.failure?.reason, "deadline_exceeded");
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
