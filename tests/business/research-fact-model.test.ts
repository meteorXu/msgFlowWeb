import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCanonicalResearchFact,
  compareResearchFactPriority,
  dedupeCanonicalResearchFacts,
} from "@/lib/research-fact-model";
import type { ResearchSearchItem } from "@/lib/research-search";

function item(id: string, content: string, createdAt: string): ResearchSearchItem {
  return {
    id,
    source: "hot",
    channelId: "channel-1",
    channelName: "测试频道",
    channelIcon: null,
    content,
    createdAt,
    links: [],
  };
}

test("buildCanonicalResearchFact picks the highest priority category once", () => {
  const fact = buildCanonicalResearchFact(
    "兴森科技",
    item("m1", "兴森科技订单催化存在风险，公司澄清未确认相关事项。", "2026-06-18T01:00:00Z"),
  );

  assert.equal(fact.category, "refutation");
  assert.equal(fact.status, "invalidated");
});

test("dedupeCanonicalResearchFacts keeps one display fact for duplicate content", () => {
  const facts = dedupeCanonicalResearchFacts([
    buildCanonicalResearchFact("兴森科技", item("m1", "兴森科技业绩改善，订单已确认。", "2026-06-18T01:00:00Z")),
    buildCanonicalResearchFact("兴森科技", item("m2", "兴森科技业绩改善，订单已确认。", "2026-06-18T02:00:00Z")),
  ]);

  assert.equal(facts.length, 1);
  assert.equal(facts[0].item.id, "m2");
});

test("compareResearchFactPriority prefers invalidation and risk over warm leads", () => {
  assert.equal(
    compareResearchFactPriority(
      { category: "risk", status: "risk" },
      { category: "catalyst", status: "watching" },
    ) < 0,
    true,
  );
  assert.equal(
    compareResearchFactPriority(
      { category: "refutation", status: "invalidated" },
      { category: "risk", status: "risk" },
    ) < 0,
    true,
  );
});
