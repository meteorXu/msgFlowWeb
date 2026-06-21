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
  assert.match(sections[0].body ?? "", /AI 算力/);
  assert.match(sections[1].items[0], /PCB/);
  assert.match(sections[4].items[0], /订单验证/);
});

test("buildResearchDigestSections keeps lead plus explanations as one research block", () => {
  const sections = buildResearchDigestSections([
    "## 今日主线",
    "AI算力与基础设施",
    "核心环节仍聚焦GPU/AI芯片、HBM、光模块。",
    "配套扩散看液冷、交换机、UPS和变压器。",
    "## 机会与催化",
    "先整理六个分块的交集与验证层级。",
    "强交集集中在算力基础设施，弱验证项需要等待订单和业绩。",
    "## 分频道摘要",
    "卖方研报：聚焦算力链条和业绩验证。",
  ].join("\n"));

  assert.equal(sections[0].items.length, 1);
  assert.match(sections[0].items[0], /AI算力与基础设施 核心环节/);
  assert.equal(sections[1].items.length, 1);
  assert.match(sections[1].items[0], /交集与验证层级/);
  assert.equal(sections[3].items[0], "卖方研报：聚焦算力链条和业绩验证。");
});

test("buildResearchDigestSections falls back to mainlines for loose text", () => {
  const sections = buildResearchDigestSections("机构观点集中在国产替代方向，但材料仍缺少订单和业绩验证。后续需要观察公告、调研纪要和产业链反馈。");

  assert.ok(sections[0].items.length >= 1);
  assert.equal(sections.slice(1).reduce((sum, section) => sum + section.items.length, 0), 0);
});
