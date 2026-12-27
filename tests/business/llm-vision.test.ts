import assert from "node:assert/strict";
import test from "node:test";
import {
  isVisionModel,
  partitionByVision,
  visionCapablePool,
} from "@/lib/llm-vision";

test("all verified vision models are recognized case-insensitively", () => {
  const visionModels = [
    "MiniMax-M3",
    "MiniMax-M3.1-Flash",
    "MiniMax-M4",
    "deepseek-v4-flash",
    "deepseek-v4.1-flash",
    "deepseek-v4.1-flash-1017",
    "glm-5.3-flash",
    "glm-5.4",
    "kimi-k3",
    "kimi-k3.1-pro",
    "minimax-m3",
    "minimax-m3.1-flash",
    "minimax-m4",
    "qwen3.8-max",
    "qwen4-max",
    "hy4std",
  ];
  for (const model of visionModels) {
    assert.equal(isVisionModel(model), true, model);
    assert.equal(isVisionModel(model.toUpperCase()), true, model.toUpperCase());
  }
  assert.equal(isVisionModel("Pro/Qwen/Qwen2-VL-72B-Instruct"), true);
  assert.equal(isVisionModel("glm-4v"), true);
});

test("verified text-only models stay text-only", () => {
  for (const model of ["deepseek-v4-pro", "glm-5.3", "deepseek-flash"]) {
    assert.equal(isVisionModel(model), false, model);
  }
  assert.equal(isVisionModel("MiniMax-Text-01"), false);
  assert.equal(isVisionModel("unknown-model"), false);
});

test("partitionByVision preserves the production pool order and capabilities", () => {
  const pool = [
    "deepseek-v4.1-flash",
    "MiniMax-M3.1-Flash",
    "MiniMax-M3",
    "deepseek-v4-flash",
    "deepseek-v4-pro",
    "glm-5.3",
    "glm-5.3-flash",
    "glm-5.4",
    "MiniMax-M4",
    "minimax-m3",
    "minimax-m3.1-flash",
    "minimax-m4",
    "kimi-k3",
    "kimi-k3.1-pro",
    "qwen3.8-max",
    "qwen4-max",
    "hy4std",
    "deepseek-v4.1-flash-1017",
    "deepseek-flash",
  ];
  const { vision, textOnly } = partitionByVision(pool);
  assert.deepEqual(vision, [
    "deepseek-v4.1-flash",
    "MiniMax-M3.1-Flash",
    "MiniMax-M3",
    "deepseek-v4-flash",
    "glm-5.3-flash",
    "glm-5.4",
    "MiniMax-M4",
    "minimax-m3",
    "minimax-m3.1-flash",
    "minimax-m4",
    "kimi-k3",
    "kimi-k3.1-pro",
    "qwen3.8-max",
    "qwen4-max",
    "hy4std",
    "deepseek-v4.1-flash-1017",
  ]);
  assert.deepEqual(textOnly, ["deepseek-v4-pro", "glm-5.3", "deepseek-flash"]);
  assert.equal(visionCapablePool(pool).length, 16);
  assert.equal(visionCapablePool(pool)[0], "deepseek-v4.1-flash");
});
