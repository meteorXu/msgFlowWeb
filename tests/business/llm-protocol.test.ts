import assert from "node:assert/strict";
import test from "node:test";
import { buildAnthropicBody, buildOpenAIResponsesBody, responseHasThinkingOnly } from "@/lib/llm-protocol";

test("buildOpenAIResponsesBody omits max_output_tokens when maxTokens is null", () => {
  const body = buildOpenAIResponsesBody(
    "gpt-5.4",
    [{ role: "user", content: "hello" }],
    null,
    0.2,
  ) as Record<string, unknown>;

  assert.equal(body.model, "gpt-5.4");
  assert.equal(body.temperature, 0.2);
  assert.ok(!("max_output_tokens" in body));
});

test("buildOpenAIResponsesBody keeps max_output_tokens when maxTokens is provided", () => {
  const body = buildOpenAIResponsesBody(
    "gpt-5.4",
    [{ role: "user", content: "hello" }],
    2048,
    0.2,
  ) as Record<string, unknown>;

  assert.equal(body.max_output_tokens, 2048);
});

test("buildAnthropicBody disables thinking for models that allow it", () => {
  const body = buildAnthropicBody(
    "MiniMax-M3",
    [{ role: "user", content: "hello" }],
    4096,
    0.3,
  ) as Record<string, unknown>;

  assert.equal(body.model, "MiniMax-M3");
  assert.deepEqual(body.thinking, { type: "disabled" });
  assert.ok(!("output_config" in body));
});

test("buildAnthropicBody uses output_config.effort for M3.1 models", () => {
  // M3.1 系列强制 adaptive thinking，带 thinking:{type:"disabled"} 会被 400 拒绝。
  const body = buildAnthropicBody(
    "MiniMax-M3.1-Flash",
    [{ role: "user", content: "hello" }],
    4096,
    0.3,
  ) as Record<string, unknown>;

  assert.equal(body.model, "MiniMax-M3.1-Flash");
  assert.ok(!("thinking" in body), "M3.1 must not send thinking.type=disabled");
  assert.deepEqual(body.output_config, { effort: "high" });
});

test("buildAnthropicBody lifts the system prompt to a top-level field", () => {
  const body = buildAnthropicBody(
    "MiniMax-M3",
    [
      { role: "system", content: "you are helpful" },
      { role: "user", content: "hello" },
    ],
    1024,
    0.2,
  ) as Record<string, unknown>;

  assert.equal(body.system, "you are helpful");
  assert.deepEqual(body.messages, [{ role: "user", content: "hello" }]);
});

test("responseHasThinkingOnly: Anthropic 格式里只有 thinking 块", () => {
  // 预算被思考吃光的典型形状：有 thinking 块，没有 text 块。
  // 智库研报摘要 2026-11-12 之后连着 24 次死在这个形状上。
  const data = {
    content: [
      { type: "thinking", thinking: "先想清楚再写……" },
    ],
    usage: { input_tokens: 100, output_tokens: 2600 },
  };
  assert.equal(responseHasThinkingOnly(data, "anthropic"), true);
});

test("responseHasThinkingOnly: 有正文就不算 thinking-only", () => {
  const data = {
    content: [
      { type: "thinking", thinking: "……" },
      { type: "text", text: "今天的主线是……" },
    ],
  };
  assert.equal(responseHasThinkingOnly(data, "anthropic"), false);
});

test("responseHasThinkingOnly: OpenAI 兼容格式看 reasoning_content", () => {
  const data = {
    choices: [
      { message: { content: "", reasoning_content: "先推理……" } },
    ],
  };
  assert.equal(responseHasThinkingOnly(data, "openai"), true);
});

test("responseHasThinkingOnly: Responses 格式看 reasoning 项", () => {
  const data = {
    output: [{ type: "reasoning", summary: [] }],
  };
  assert.equal(responseHasThinkingOnly(data, "openai"), true);
});

test("responseHasThinkingOnly: 什么都没有就返回 false（别乱加重试）", () => {
  assert.equal(responseHasThinkingOnly({}, "anthropic"), false);
  assert.equal(responseHasThinkingOnly({ choices: [] }, "openai"), false);
  assert.equal(
    responseHasThinkingOnly({ choices: [{ message: { content: "" } }] }, "openai"),
    false,
  );
});
