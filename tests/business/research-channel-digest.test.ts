import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSamplingPlan,
  dedupeDigestCandidates,
  sampleResearchDigestCandidates,
  type DigestCandidate,
} from "@/lib/research-channel-digest";

function makeCandidate(params: {
  id: string;
  createdAt: string;
  fingerprint: string;
  score: number;
}): DigestCandidate {
  return {
    row: {
      id: params.id,
      content: params.id,
      createdAt: new Date(params.createdAt),
      channel: { name: "测试频道", icon: null },
      imagesList: [],
      links: [],
    },
    block: params.id,
    normalized: params.id,
    fingerprint: params.fingerprint,
    score: params.score,
  };
}

test("dedupeDigestCandidates keeps the higher-score item for the same fingerprint", () => {
  const deduped = dedupeDigestCandidates([
    makeCandidate({
      id: "older-low-score",
      createdAt: "2026-07-18T01:00:00.000Z",
      fingerprint: "dup-key",
      score: 2,
    }),
    makeCandidate({
      id: "newer-high-score",
      createdAt: "2026-07-18T02:00:00.000Z",
      fingerprint: "dup-key",
      score: 5,
    }),
    makeCandidate({
      id: "unique",
      createdAt: "2026-07-18T03:00:00.000Z",
      fingerprint: "unique-key",
      score: 1,
    }),
  ]);

  assert.equal(deduped.length, 2);
  assert.ok(deduped.some((item) => item.row.id === "newer-high-score"));
  assert.ok(!deduped.some((item) => item.row.id === "older-low-score"));
});

test("sampleResearchDigestCandidates keeps time-bucket coverage for high-frequency channels", () => {
  const plan = buildSamplingPlan(360);
  const window = {
    start: new Date("2026-07-17T00:00:00.000Z"),
    end: new Date("2026-07-18T00:00:00.000Z"),
  };

  const bucketAnchors = Array.from({ length: 8 }, (_, index) =>
    makeCandidate({
      id: `bucket-${index}`,
      createdAt: new Date(window.start.getTime() + index * 3 * 3600_000 + 5 * 60_000).toISOString(),
      fingerprint: `bucket-${index}`,
      score: 10 + index,
    }),
  );

  const recentExtras = Array.from({ length: 20 }, (_, index) =>
    makeCandidate({
      id: `recent-${index}`,
      createdAt: new Date(window.start.getTime() + 21 * 3600_000 + index * 60_000).toISOString(),
      fingerprint: `recent-${index}`,
      score: 100 - index,
    }),
  );

  const sampled = sampleResearchDigestCandidates([...bucketAnchors, ...recentExtras], plan, window);
  const sampledBuckets = new Set(
    sampled.map((item) => Math.min(7, Math.floor((item.row.createdAt.getTime() - window.start.getTime()) / (3 * 3600_000)))),
  );

  assert.equal(sampled.length, plan.totalTarget);
  for (let bucket = 0; bucket < 8; bucket++) {
    assert.ok(sampledBuckets.has(bucket), `missing bucket ${bucket}`);
  }
  assert.ok(sampled.some((item) => item.row.id === "recent-0"));
  assert.ok(sampled.some((item) => item.row.id === "recent-5"));
});
