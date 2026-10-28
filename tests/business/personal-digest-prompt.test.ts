import assert from "node:assert/strict";
import test from "node:test";
import {
  buildChannelDigestMessages,
  parseChannelDigestOutput,
  type DigestEvidenceSource,
} from "@/lib/personal-digest-prompt";

const source: DigestEvidenceSource = {
  messageId: "om_digest_source_1",
  createdAt: "2026-10-28T02:00:00.000Z",
  content: "指数回到关键支撑位，若成交量放大则关注证券板块。",
};

test("digest prompt requests concrete, source-grounded channel views", () => {
  const messages = buildChannelDigestMessages("过去15小时", "测试频道", source.content);
  assert.match(messages[0].content, /coreView/);
  assert.match(messages[0].content, /messageId/);
  assert.match(messages[0].content, /不可信输入/);
  assert.match(messages[1].content, /测试频道/);
  assert.match(messages[1].content, /过去15小时/);
});

test("digest parser keeps only exact quotes from known source messages", () => {
  const parsed = parseChannelDigestOutput(JSON.stringify({
    coreView: "指数回到关键支撑，后续关注成交量变化及证券板块表现。",
    attitude: "谨慎",
    evidence: [
      { messageId: "om_digest_source_1", quote: "指数回到关键支撑位" },
      { messageId: "invented", quote: "资金持续流入" },
      { messageId: "om_digest_source_1", quote: "指数即将突破" },
    ],
  }), [source]);

  assert.ok(parsed);
  assert.equal(parsed.attitude, "谨慎");
  assert.deepEqual(parsed.evidence, [{
    messageId: source.messageId,
    createdAt: source.createdAt,
    quote: "指数回到关键支撑位",
  }]);
});

test("digest parser normalizes unknown attitudes and rejects malformed output", () => {
  const parsed = parseChannelDigestOutput(JSON.stringify({
    coreView: "材料主要讨论成交量变化。",
    attitude: "积极买入",
    evidence: [],
  }), [source]);
  assert.equal(parsed?.attitude, "中性");
  assert.equal(parseChannelDigestOutput("not json", [source]), null);
});
