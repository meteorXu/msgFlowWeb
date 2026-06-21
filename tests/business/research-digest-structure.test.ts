import assert from "node:assert/strict";
import test from "node:test";
import { buildResearchDigestSections } from "@/lib/research-digest-structure";

test("buildResearchDigestSections normalizes fixed research digest headings", () => {
  const sections = buildResearchDigestSections([
    "## 今日主线",
    "- **AI 算力**：产业链订单被多个频道提及，仍需跟踪交付节奏。",
    "## 机会与催化",
    "1. **PCB**：机构观点提到景气度改善，关注业绩验证。",
    "## 分歧与风险",
    "- **高位股**：部分信源提示短线拥挤。",
    "## 分频道摘要",
    "- **卖方研报**：覆盖 AI 服务器链条。",
    "## 跟踪清单",
    "- **订单验证**：继续跟踪客户公告和产业链反馈。",
  ].join("\n"));

  assert.deepEqual(sections.map((section) => section.id), [
    "mainlines",
    "catalysts",
    "risks",
    "channels",
    "watchlist",
  ]);
  assert.equal(sections[0].items.length, 1);
  assert.match(sections[1].items[0], /PCB/);
  assert.match(sections[4].items[0], /订单验证/);
});

test("buildResearchDigestSections falls back to mainlines for loose text", () => {
  const sections = buildResearchDigestSections("机构观点集中在国产替代方向，但材料仍缺少订单和业绩验证。后续需要观察公告、调研纪要和产业链反馈。");

  assert.ok(sections[0].items.length >= 1);
  assert.equal(sections.slice(1).reduce((sum, section) => sum + section.items.length, 0), 0);
});
