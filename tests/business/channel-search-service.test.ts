import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSearchSnippet,
  normalizeChannelSearchLimit,
  normalizeChannelSearchQuery,
} from "@/lib/channel-search-service";

test("normalizeChannelSearchQuery compacts whitespace and clamps length", () => {
  const query = normalizeChannelSearchQuery(`  AI   capex\n\n${"x".repeat(120)}  `);
  assert.equal(query.startsWith("AI capex "), true);
  assert.equal(query.length, 80);
});

test("normalizeChannelSearchLimit keeps typeahead requests within bounds", () => {
  assert.equal(normalizeChannelSearchLimit("0"), 1);
  assert.equal(normalizeChannelSearchLimit("99"), 20);
  assert.equal(normalizeChannelSearchLimit("bad"), 12);
});

test("buildSearchSnippet centers the excerpt around the match", () => {
  const snippet = buildSearchSnippet(
    "盘前关注 AI capex 约束仍然是存储器，不是自研卡。",
    "存储器",
    8,
  );
  assert.match(snippet, /存储器/);
  assert.equal(snippet.startsWith("..."), true);
});
