import assert from "node:assert/strict";
import test from "node:test";
import { buildAnthropicBody, buildOpenAIResponsesBody } from "@/lib/llm-protocol";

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
