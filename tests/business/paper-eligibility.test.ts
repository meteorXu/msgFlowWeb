import assert from "node:assert/strict";
import test from "node:test";
import {
  PAPER_STRICT_CONFIRMATION_START_DATE,
  decidePaperEligibility,
  paperDigestVerdict,
} from "@/lib/paper-eligibility";

const BASE = {
  signalsEnabled: true,
  ruleAction: "buy" as const,
  override: null,
  digest: "no_digest" as const,
  publishedDate: "2026-12-18",
};

test("signalsEnabled=false 是绝对门禁，人工买入改判也不能绕过", () => {
  const decision = decidePaperEligibility({
    ...BASE,
    signalsEnabled: false,
    override: "buy",
    digest: "confirmed",
  });
  assert.equal(decision.executable, false);
  assert.equal(decision.source, "channel_disabled");
  assert.equal(decision.reason, "channel_signals_disabled");
});

test("人工 buy/sell 确认即使规则层没有候选也可成交", () => {
  const decision = decidePaperEligibility({
    ...BASE,
    ruleAction: null,
    override: "sell",
  });
  assert.deepEqual(decision, {
    executable: true,
    action: "sell",
    source: "manual_override",
    reason: "manual_override",
  });
});

test("人工非交易改判否决规则候选", () => {
  for (const override of ["noise", "plan", "review", "watch", "research"] as const) {
    const decision = decidePaperEligibility({
      ...BASE,
      override,
      digest: "confirmed",
    });
    assert.equal(decision.executable, false, override);
    assert.equal(decision.source, "manual_override");
    assert.equal(decision.reason, `manual_override_${override}`);
  }
});

test("digest confirmed 放行规则候选", () => {
  const decision = decidePaperEligibility({
    ...BASE,
    ruleAction: "sell",
    digest: "confirmed",
  });
  assert.deepEqual(decision, {
    executable: true,
    action: "sell",
    source: "digest_confirmed",
    reason: "digest_confirmed",
  });
});

test("digest noise 与未复核均拒绝", () => {
  const noise = decidePaperEligibility({ ...BASE, digest: "noise" });
  assert.equal(noise.executable, false);
  assert.equal(noise.reason, "digest_noise");
  const unreviewed = decidePaperEligibility({ ...BASE, digest: "unreviewed" });
  assert.equal(unreviewed.executable, false);
  assert.equal(unreviewed.reason, "digest_unreviewed");
});

test("严格起始日之后缺少 digest 的规则候选不成交", () => {
  const decision = decidePaperEligibility({
    ...BASE,
    publishedDate: PAPER_STRICT_CONFIRMATION_START_DATE,
  });
  assert.equal(decision.executable, false);
  assert.equal(decision.source, "digest_rejected");
  assert.equal(decision.reason, "digest_missing");
});

test("严格起始日之前的场次保留旧规则成交为 legacy_unconfirmed", () => {
  const decision = decidePaperEligibility({
    ...BASE,
    publishedDate: "2026-12-17",
  });
  assert.deepEqual(decision, {
    executable: true,
    action: "buy",
    source: "legacy_unconfirmed",
    reason: "legacy_unconfirmed",
  });
});

test("缺少发布日期绝不进入旧兼容回退", () => {
  const decision = decidePaperEligibility({ ...BASE, publishedDate: null });
  assert.equal(decision.executable, false);
  assert.equal(decision.source, "digest_rejected");
  assert.equal(decision.reason, "missing_published_date");
});

test("规则层非买卖且无人改判时不成交", () => {
  const decision = decidePaperEligibility({ ...BASE, ruleAction: null });
  assert.equal(decision.executable, false);
  assert.equal(decision.source, "rule_unconfirmed");
  assert.equal(decision.reason, "rule_not_trade");
});

test("paperDigestVerdict 按 confirmedIds/noiseIds 判定", () => {
  const record = { confirmedIds: ["a"], noiseIds: ["b"] };
  assert.equal(paperDigestVerdict({ logicalId: "a", record }), "confirmed");
  assert.equal(paperDigestVerdict({ logicalId: "b", record }), "noise");
  assert.equal(paperDigestVerdict({ logicalId: "c", record }), "unreviewed");
  assert.equal(paperDigestVerdict({ logicalId: "a", record: null }), "no_digest");
  assert.equal(paperDigestVerdict({ logicalId: "a", record: undefined }), "no_digest");
});
