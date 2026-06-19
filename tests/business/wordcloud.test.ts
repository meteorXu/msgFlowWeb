import assert from "node:assert/strict";
import test from "node:test";
import {
  countWordCloudTerms,
  extractWordCloudCandidates,
  isValidWordCloudWord,
} from "@/lib/wordcloud";

test("extractWordCloudCandidates creates two to four character terms", () => {
  const candidates = extractWordCloudCandidates("AI芯片涨停，新能源回落");

  assert.ok(candidates.includes("芯片"));
  assert.ok(candidates.includes("涨停"));
  assert.ok(candidates.includes("新能源"));
  assert.ok(candidates.includes("回落"));
});

test("isValidWordCloudWord keeps whitelist terms and blocks vague terms", () => {
  assert.equal(isValidWordCloudWord("涨停"), true);
  assert.equal(isValidWordCloudWord("市场"), false);
  assert.equal(isValidWordCloudWord("不存在"), false);
});

test("countWordCloudTerms ranks whitelist words by frequency", () => {
  const words = countWordCloudTerms([
    "芯片涨停，芯片继续拉升",
    "新能源回落，芯片分化",
  ]);

  assert.deepEqual(words.slice(0, 4), [
    { word: "芯片", count: 6 },
    { word: "涨停", count: 2 },
    { word: "拉升", count: 2 },
    { word: "新能源", count: 2 },
  ]);
});
