import assert from "node:assert/strict";
import test from "node:test";
import { buildOpenAIResponsesBody } from "@/lib/llm-protocol";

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
