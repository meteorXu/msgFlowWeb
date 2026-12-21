import assert from "node:assert/strict";
import test from "node:test";
import {
  isVisionModel,
  partitionByVision,
  visionCapablePool,
} from "@/lib/llm-vision";

test("verified vision models are recognized", () => {
  assert.equal(isVisionModel("MiniMax-M3"), true);
  assert.equal(isVisionModel("MiniMax-M3.1-Flash"), true);
  assert.equal(isVisionModel("Pro/Qwen/Qwen2-VL-72B-Instruct"), true);
  assert.equal(isVisionModel("glm-4v"), true);
});

test("unverified models are treated as text-only (never assume vision)", () => {
  assert.equal(isVisionModel("MiniMax-Text-01"), false);
  assert.equal(isVisionModel("deepseek-v4.1-flash"), false);
  assert.equal(isVisionModel("deepseek-flash"), false);
  // glm-5.3 / glm-5.3-flash carry no vision marker; we could not verify them,
  // so they must not receive image calls.
  assert.equal(isVisionModel("glm-5.3"), false);
  assert.equal(isVisionModel("glm-5.3-flash"), false);
});

test("partitionByVision splits the production pool conservatively", () => {
  const pool = [
    "deepseek-v4.1-flash",
    "MiniMax-M3.1-Flash",
    "MiniMax-M3",
    "glm-5.3",
    "glm-5.3-flash",
    "deepseek-flash",
  ];
  const { vision, textOnly } = partitionByVision(pool);
  assert.deepEqual(vision.sort(), ["MiniMax-M3", "MiniMax-M3.1-Flash"].sort());
  assert.deepEqual(
    textOnly.sort(),
    ["deepseek-flash", "deepseek-v4.1-flash", "glm-5.3", "glm-5.3-flash"].sort(),
  );
  assert.deepEqual(visionCapablePool(pool), ["MiniMax-M3.1-Flash", "MiniMax-M3"]);
});
