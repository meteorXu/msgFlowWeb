/**
 * Vision-capability registry for the LLM pool.
 *
 * The text pool (`LLM_MODEL` / `LLM_MODEL_POOL` / `LLM_FIRST_FALLBACK_*`)
 * carries plain strings with no capability metadata. Anything that sends an
 * image must only go to a model that can actually see it; routing an image to
 * a text-only model fails. This registry is the single source of truth for
 * "can this model take an image", so the OCR chain and any future image call
 * route by capability instead of by guesswork.
 *
 * Conservative rule: a model is vision-capable only when we have verified it
 * accepts image input. Names match the pool strings used in production.
 */
const VERIFIED_VISION_MODELS = new Set<string>([
  "minimax-m3",
  "minimax-m3.1-flash",
  "minimax-m4",
  "deepseek-v4-flash",
  "deepseek-v4.1-flash",
  "deepseek-v4.1-flash-1017",
  "glm-5.3-flash",
  "glm-5.4",
  "kimi-k3",
  "kimi-k3.1-pro",
  "qwen3.8-max",
  "qwen4-max",
  "hy4std",
]);

const LEGACY_VISION_PATTERNS: ReadonlyArray<RegExp> = [
  /^glm-.*(vl|vision|4v)/i,
  /qwen.*-?vl/i,
  /qwen2-vl/i,
  /deepseek.*(vl|vision)/i,
];

/** True when the model is known to accept image input. */
export function isVisionModel(model: string): boolean {
  const normalized = model.trim().toLowerCase();
  if (VERIFIED_VISION_MODELS.has(normalized)) return true;
  return LEGACY_VISION_PATTERNS.some((pattern) => pattern.test(normalized));
}

/** Keep only the vision-capable models of a pool, preserving order. */
export function visionCapablePool(pool: readonly string[]): string[] {
  return pool.filter(isVisionModel);
}

/**
 * Partition a pool by vision capability, for logging/ops: which models can
 * take an image and which are text-only.
 */
export function partitionByVision(pool: readonly string[]): {
  vision: string[];
  textOnly: string[];
} {
  const vision: string[] = [];
  const textOnly: string[] = [];
  for (const model of pool) {
    (isVisionModel(model) ? vision : textOnly).push(model);
  }
  return { vision, textOnly };
}
