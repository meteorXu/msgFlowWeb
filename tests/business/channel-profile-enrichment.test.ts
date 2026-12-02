import assert from "node:assert/strict";
import test from "node:test";
import {
  buildExperienceEvidenceDraft,
  buildProfileCandidates,
  dedupeExperienceEvidenceDrafts,
  isCurrentExperienceClassification,
  isProfileGenerationBlocked,
  needsExperienceProfile,
  selectExperienceEvidenceSamples,
  type ChannelProfileCandidateSource,
  type ExperienceClassificationRow,
  type ExperienceEvidenceDraft,
} from "@/lib/channel-profile-enrichment";
import { SIGNAL_RULE_VERSION } from "@/lib/trading-signal";

const NOW = new Date("2026-12-03T08:00:00.000Z");

function candidate(
  overrides: Partial<ChannelProfileCandidateSource> = {},
): ChannelProfileCandidateSource {
  return {
    id: "channel-1",
    name: "Channel 1",
    category: "kol",
    icon: null,
    investmentStyle: null,
    description: null,
    descriptionSource: null,
    descriptionRuleVersion: null,
    descriptionSignalContextVersion: null,
    descriptionGeneratedAt: null,
    descriptionGenerationError: null,
    signalContextVersion: 1,
    weight: 5,
    updatedAt: NOW,
    isActive: true,
    ...overrides,
  };
}

function classification(
  overrides: Partial<ExperienceClassificationRow> = {},
): ExperienceClassificationRow {
  return {
    id: "classification-1",
    sourceTable: "Message",
    sourceId: "message-1",
    messageId: "message-1",
    originalMessageId: null,
    feishuMsgId: "feishu-1",
    channelId: "channel-1",
    messageAt: NOW,
    action: "experience",
    ruleVersion: SIGNAL_RULE_VERSION,
    signalContextVersion: 1,
    matchedJson: "{}",
    evidenceJson: "{}",
    contextJson: "{}",
    ...overrides,
  };
}

function evidenceDraft(
  index: number,
  overrides: Partial<ExperienceEvidenceDraft> = {},
): ExperienceEvidenceDraft {
  return {
    classificationId: `classification-${index}`,
    sourceTable: "Message",
    sourceId: `message-${index}`,
    messageId: `message-${index}`,
    originalMessageId: null,
    feishuMsgId: `feishu-${index}`,
    messageAt: new Date(NOW.getTime() + index * 60_000),
    excerpt: `note-${index}`,
    matchedJson: "{}",
    evidenceJson: "{}",
    contextJson: "{}",
    ruleVersion: SIGNAL_RULE_VERSION,
    signalContextVersion: 1,
    ...overrides,
  };
}

test("manual and legacy descriptions are protected", () => {
  assert.equal(needsExperienceProfile(candidate({
    description: "manual text",
    descriptionSource: "manual",
  })), false);
  assert.equal(needsExperienceProfile(candidate({
    description: "legacy text",
    descriptionSource: null,
  })), false);
  assert.equal(needsExperienceProfile(candidate({ description: "" })), true);
});

test("experience descriptions are regenerated only when rule or context changes", () => {
  assert.equal(needsExperienceProfile(candidate({
    description: "current",
    descriptionSource: "experience",
    descriptionRuleVersion: SIGNAL_RULE_VERSION,
    descriptionSignalContextVersion: 1,
  })), false);
  assert.equal(needsExperienceProfile(candidate({
    description: "old",
    descriptionSource: "experience",
    descriptionRuleVersion: SIGNAL_RULE_VERSION,
    descriptionSignalContextVersion: 0,
  })), true);
});

test("only current-rule experience classifications are eligible", () => {
  assert.equal(isCurrentExperienceClassification(classification(), 1), true);
  assert.equal(isCurrentExperienceClassification(classification({ action: "buy" }), 1), false);
  assert.equal(isCurrentExperienceClassification(classification({ ruleVersion: "old" }), 1), false);
  assert.equal(isCurrentExperienceClassification(classification(), 2), false);
});

test("candidate selection filters inactive, protected, current, and untagged channels", () => {
  const candidates = buildProfileCandidates([
    candidate({ id: "a", weight: 9 }),
    candidate({ id: "b", isActive: false }),
    candidate({ id: "manual", description: "manual", descriptionSource: "manual" }),
    candidate({
      id: "current",
      description: "current",
      descriptionSource: "experience",
      descriptionRuleVersion: SIGNAL_RULE_VERSION,
      descriptionSignalContextVersion: 1,
    }),
    candidate({ id: "untagged" }),
  ], [
    { channelId: "a", signalContextVersion: 1, _count: { _all: 3 } },
    { channelId: "b", signalContextVersion: 1, _count: { _all: 2 } },
    { channelId: "manual", signalContextVersion: 1, _count: { _all: 4 } },
    { channelId: "current", signalContextVersion: 1, _count: { _all: 5 } },
  ]);

  assert.deepEqual(candidates.map((item) => [item.id, item.experienceCount]), [["a", 3]]);
});

test("blocked generation errors only suppress the same rule and context", () => {
  const blocked = candidate({
    descriptionGenerationError: `blocked:${SIGNAL_RULE_VERSION}:1:no source`,
  });
  assert.equal(isProfileGenerationBlocked(blocked), true);
  assert.equal(isProfileGenerationBlocked({ ...blocked, signalContextVersion: 2 }), false);
});

test("evidence drafts merge successful OCR and ignore failed OCR", () => {
  const draft = buildExperienceEvidenceDraft(classification(), {
    content: "Core view",
    imagesJson: JSON.stringify([
      { ocrStatus: "success", ocrText: "OCR detail" },
      { ocrStatus: "failed", ocrText: "must not appear" },
    ]),
  });

  assert.ok(draft);
  assert.match(draft.excerpt, /Core view/);
  assert.match(draft.excerpt, /OCR detail/);
  assert.doesNotMatch(draft.excerpt, /must not appear/);
});

test("evidence dedupe is idempotent by source, rule, and context", () => {
  const first = evidenceDraft(1);
  const second = evidenceDraft(2, { sourceId: first.sourceId });
  const third = evidenceDraft(3, { sourceId: first.sourceId, signalContextVersion: 2 });

  assert.deepEqual(
    dedupeExperienceEvidenceDrafts([first, second, third]).map((item) => item.classificationId),
    [first.classificationId, third.classificationId],
  );
});

test("sample selection caps count, characters, and keeps newest evidence", () => {
  const drafts = Array.from({ length: 100 }, (_, index) => evidenceDraft(index));
  const byCount = selectExperienceEvidenceSamples(drafts, 80, 20_000);
  assert.equal(byCount.length, 80);
  assert.equal(byCount[0]?.classificationId, "classification-99");

  const compact = Array.from({ length: 5 }, (_, index) => evidenceDraft(index, { excerpt: "abcd" }));
  assert.deepEqual(
    selectExperienceEvidenceSamples(compact, 5, 12).map((item) => item.classificationId),
    ["classification-4", "classification-3", "classification-2"],
  );
});
