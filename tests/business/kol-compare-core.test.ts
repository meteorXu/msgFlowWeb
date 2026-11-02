import assert from "node:assert/strict";
import test from "node:test";
import {
  appendKolSourceMessage,
  buildKolChannelMessages,
  buildKolComparisonMessages,
  kolComparableMessageWhere,
  parseKolChannelOutput,
  parseKolComparisonOutput,
  type KolEvidenceSource,
  type KolMaterialSelection,
} from "@/lib/kol-compare-core";

const source: KolEvidenceSource = {
  messageId: "om_source_1",
  createdAt: "2026-10-28T02:00:00.000Z",
  content: "指数回到关键支撑位，若成交量放大则关注证券板块。",
};

test("eligible KOL channels are public, active, non-research and non-news channels with messages in-window", () => {
  const since = new Date("2026-10-27T10:00:00.000Z");
  // 契约测试：KOL 口径 = 普通 KOL 频道（category 为 null），
  // 排除智库(research)与 7×24 快讯(news)两类特殊频道。
  // 形状写死而非引用 regularChannelRelation —— 这样口径一旦变动，
  // 测试会失败并提醒同步更新，而不是跟着实现静默漂移。
  assert.deepEqual(kolComparableMessageWhere(since), {
    createdAt: { gte: since },
    channel: {
      isActive: true,
      isListed: true,
      AND: [
        { OR: [{ category: null }, { category: { not: "research" } }] },
        { OR: [{ category: null }, { category: { not: "news" } }] },
      ],
    },
  });
  assert.deepEqual(kolComparableMessageWhere(since, ["c1", "c2"]).channelId, {
    in: ["c1", "c2"],
  });
  assert.equal(kolComparableMessageWhere(since, "c1").channelId, "c1");
});

test("channel material keeps exact timestamp and message id while respecting the character budget", () => {
  const empty: KolMaterialSelection = {
    material: "",
    sources: [],
    chars: 0,
    reachedBudget: false,
  };
  const full = appendKolSourceMessage(empty, source, 500);
  assert.match(full.material, /2026-10-28T02:00:00\.000Z/);
  assert.match(full.material, /message_id=om_source_1/);
  assert.equal(full.sources[0].content, source.content);

  const longSource = { ...source, content: "具体观点".repeat(40) };
  const truncated = appendKolSourceMessage(empty, longSource, 140);
  assert.equal(truncated.chars, truncated.material.length);
  assert.ok(truncated.chars <= 140);
  assert.equal(truncated.reachedBudget, true);
  assert.match(truncated.material, /预算截断/);
});

test("channel material has no fixed message-count cutoff below its character budget", () => {
  let selection: KolMaterialSelection = {
    material: "",
    sources: [],
    chars: 0,
    reachedBudget: false,
  };
  for (let index = 0; index < 125; index += 1) {
    selection = appendKolSourceMessage(
      selection,
      {
        messageId: "om_" + index,
        createdAt: source.createdAt,
        content: "包含具体指数和成交量依据的频道观点。",
      },
      100_000,
    );
  }
  assert.equal(selection.sources.length, 125);
  assert.equal(selection.reachedBudget, false);
});

test("channel prompt requests concrete, source-grounded views", () => {
  const messages = buildKolChannelMessages("收盘后至今", "测试频道", source.content);
  assert.match(messages[0].content, /原始事实|原始消息/);
  assert.match(messages[0].content, /message_id/);
  assert.match(messages[1].content, /测试频道/);
  assert.match(messages[1].content, /指数回到关键支撑位/);
});

test("channel parser accepts only exact quotes from known source messages", () => {
  const parsed = parseKolChannelOutput(JSON.stringify({
    coreView: "指数回到关键支撑位，若放量则关注证券板块。",
    attitude: "谨慎",
    evidence: [
      { messageId: "om_source_1", quote: "指数回到关键支撑位" },
      { messageId: "invented", quote: "利率已经下调" },
      { messageId: "om_source_1", quote: "指数正在突破" },
    ],
  }), [source]);

  assert.ok(parsed);
  assert.equal(parsed.attitude, "谨慎");
  assert.deepEqual(parsed.evidence.map((item) => item.messageId), ["om_source_1"]);
  assert.equal(parsed.evidence[0].createdAt, source.createdAt);
});

test("comparison prompt carries each channel's core view and evidence", () => {
  const messages = buildKolComparisonMessages("2026-10-28", [{
    channelName: "测试频道",
    coreView: "关注证券板块的成交量变化。",
    attitude: "中性",
    evidence: [{ messageId: "om_source_1", createdAt: source.createdAt, quote: source.content }],
  }]);
  assert.match(messages[1].content, /测试频道/);
  assert.match(messages[1].content, /om_source_1/);
  assert.match(messages[1].content, /成交量变化/);
});

test("comparison parser normalizes bounded structured output", () => {
  const parsed = parseKolComparisonOutput(JSON.stringify({
    summary: "频道主要关注支撑位和成交量。",
    consensus: ["观察成交量"],
    divergence: ["对支撑强度判断不同"],
  }));
  assert.deepEqual(parsed, {
    summary: "频道主要关注支撑位和成交量。",
    consensus: ["观察成交量"],
    divergence: ["对支撑强度判断不同"],
  });
});
