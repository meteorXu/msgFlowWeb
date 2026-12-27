/**
 * OCR Service - Direct integration with SiliconFlow and MiniMax APIs
 * Replaces Python OCR engine dependency for msgFlowWeb
 */

import { isVisionModel } from "@/lib/llm-vision";
import { cleanOcrText } from "./ocr-text-cleaner";
import { getMinimaxApiKey, getMinimaxOcrEndpoint } from "./runtime-secrets";

type OCRProvider = "siliconflow" | "minimax" | "anytokens";

type OCRError = {
  provider: string;
  error: string;
  statusCode?: number;
};

type OCRResult = {
  success: boolean;
  text?: string;
  provider?: OCRProvider;
  model?: string;
  latency?: number;
  errors: OCRError[];
};

type ProviderConfig = {
  apiKey: string;
  endpoint: string;
  model: string;
  maxRetries: number;
  timeoutMs: number;
};

// Load configuration from environment variables
const PROVIDERS: Record<OCRProvider, ProviderConfig> = {
  siliconflow: {
    apiKey: process.env.SILICONFLOW_API_KEY || "",
    endpoint: process.env.SILICONFLOW_OCR_ENDPOINT || "https://api.siliconflow.cn/v1/ocr",
    model: process.env.SILICONFLOW_OCR_MODEL || "Pro/Qwen/Qwen2-VL-72B-Instruct",
    maxRetries: 2,
    timeoutMs: 30000,
  },
  minimax: {
    // key 与端点从 runtime-secrets 取：后台改完立刻生效，
    // 没有后台配置时回落到环境变量（见 lib/runtime-secrets.ts）。
    apiKey: "",
    endpoint: "",
    model: process.env.MINIMAX_OCR_MODEL || "MiniMax-M3",
    maxRetries: 2,
    timeoutMs: 120000,
  },
  anytokens: {
    // AnyTokens is the final OCR fallback. Configuration is resolved on each
    // call so an env change or a test stub does not require a module reload.
    apiKey: "",
    endpoint: "https://anytokens.cc/v1/chat/completions",
    model: "MiniMax-M3.1-Flash",
    maxRetries: 1,
    timeoutMs: 60000,
  },
};

function resolveAnyTokensConfig(): ProviderConfig {
  const apiKey = (process.env.ANYTOKENS_OCR_API_KEY || process.env.LLM_FIRST_FALLBACK_API_KEY || "").trim();
  const endpoint = (process.env.ANYTOKENS_OCR_ENDPOINT || PROVIDERS.anytokens.endpoint).trim();
  const model = (process.env.ANYTOKENS_OCR_MODEL || PROVIDERS.anytokens.model).trim();
  const timeoutMs = Number(process.env.ANYTOKENS_OCR_TIMEOUT_SEC || 60) * 1000;
  return {
    ...PROVIDERS.anytokens,
    apiKey,
    endpoint,
    model,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : PROVIDERS.anytokens.timeoutMs,
  };
}

function extractOpenAiMessageText(data: unknown): string {
  const record = data as {
    choices?: Array<{ message?: { content?: unknown } }>;
    data?: { text?: unknown };
  } | null;
  const content = record?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === "string") return block;
        if (!block || typeof block !== "object") return "";
        const item = block as { type?: string; text?: string };
        return item.type === "text" || typeof item.text === "string" ? item.text ?? "" : "";
      })
      .join("");
  }
  const legacy = record?.data?.text;
  return typeof legacy === "string" ? legacy : "";
}

/** MiniMax 的 key/端点是异步取的（可能在数据库里），用之前先补齐。 */
async function resolveMiniMaxConfig(): Promise<ProviderConfig> {
  const [apiKey, endpoint] = await Promise.all([
    getMinimaxApiKey(),
    getMinimaxOcrEndpoint(),
  ]);
  return { ...PROVIDERS.minimax, apiKey, endpoint };
}

/**
 * Call SiliconFlow OCR API
 */
async function callSiliconFlow(imageBase64: string): Promise<OCRResult> {
  const config = PROVIDERS.siliconflow;
  if (!config.apiKey) {
    return {
      success: false,
      errors: [{ provider: "siliconflow", error: "API key not configured" }],
    };
  }

  const startTime = Date.now();

  try {
    const response = await fetch(config.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        image: `data:image/jpeg;base64,${imageBase64}`,
        prompt: "请识别图片中的所有文字内容，保持原有格式和排版。",
      }),
      signal: AbortSignal.timeout(config.timeoutMs), // default 30s timeout
    });

    const latency = Date.now() - startTime;

    if (!response.ok) {
      const errorText = await response.text().catch(() => "Unknown error");
      return {
        success: false,
        errors: [
          {
            provider: "siliconflow",
            error: `HTTP ${response.status}: ${errorText}`,
            statusCode: response.status,
          },
        ],
      };
    }

    const data = await response.json();

    // Extract text from response
    const rawText = data.choices?.[0]?.message?.content || data.text || "";

    if (!rawText || rawText.trim().length === 0) {
      return {
        success: false,
        errors: [{ provider: "siliconflow", error: "Empty OCR result" }],
      };
    }

    // Clean the OCR text using trading's cleaning logic
    const cleanedText = cleanOcrText(rawText);

    return {
      success: true,
      text: cleanedText,
      provider: "siliconflow",
      model: config.model,
      latency,
      errors: [],
    };
  } catch (error) {
    return {
      success: false,
      errors: [
        {
          provider: "siliconflow",
          error: error instanceof Error ? error.message : String(error),
        },
      ],
    };
  }
}

/**
 * Call MiniMax OCR API
 */
async function callMiniMax(imageBase64: string): Promise<OCRResult> {
  // Never send an image to a model that cannot see: a misconfigured text-only
  // OCR model must fail loudly here instead of returning a provider error.
  const configuredModel = process.env.MINIMAX_OCR_MODEL || PROVIDERS.minimax.model;
  if (!isVisionModel(configuredModel)) {
    return {
      success: false,
      errors: [{
        provider: "minimax",
        error: `OCR model ${configuredModel} is not vision-capable; refusing to send an image`,
      }],
    };
  }
  const config = await resolveMiniMaxConfig();
  if (!config.apiKey) {
    return {
      success: false,
      errors: [{ provider: "minimax", error: "API key not configured" }],
    };
  }

  const startTime = Date.now();

  try {
    // MiniMax's Anthropic-compatible endpoint takes the image as a content block.
    // The legacy /v1/text/ocr endpoint returns 404 and is no longer accepted.
    const response = await fetch(config.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": config.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: 4096,
        thinking: { type: "disabled" },
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: { type: "base64", media_type: "image/jpeg", data: imageBase64 },
              },
              { type: "text", text: "请识别图片中的全部文字，保持原有换行与排版，只输出识别结果。" },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(120000),
    });

    const latency = Date.now() - startTime;

    if (!response.ok) {
      const errorText = await response.text().catch(() => "Unknown error");
      return {
        success: false,
        errors: [
          {
            provider: "minimax",
            error: `HTTP ${response.status}: ${errorText}`,
            statusCode: response.status,
          },
        ],
      };
    }

    const data = await response.json();

    // Anthropic-style content blocks: [{ type: "text", text: "..." }]
    const rawText =
      (Array.isArray(data.content)
        ? data.content
            .filter((block: { type?: string }) => block?.type === "text")
            .map((block: { text?: string }) => block.text ?? "")
            .join("")
        : "") ||
      data.text ||
      data.result?.text ||
      "";

    if (!rawText || rawText.trim().length === 0) {
      return {
        success: false,
        errors: [{ provider: "minimax", error: "Empty OCR result" }],
      };
    }

    // Clean the OCR text using trading's cleaning logic
    const cleanedText = cleanOcrText(rawText);

    return {
      success: true,
      text: cleanedText,
      provider: "minimax",
      model: config.model,
      latency,
      errors: [],
    };
  } catch (error) {
    return {
      success: false,
      errors: [
        {
          provider: "minimax",
          error: error instanceof Error ? error.message : String(error),
        },
      ],
    };
  }
}

/**
 * Perform OCR with fallback chain: SiliconFlow → MiniMax
 * Returns first successful result, or all errors if all providers fail
 */
/**
 * Call AnyTokens OpenAI-compatible OCR API as the final fallback.
 */
async function callAnyTokens(imageBase64: string): Promise<OCRResult> {
  const config = resolveAnyTokensConfig();
  if (!isVisionModel(config.model)) {
    return {
      success: false,
      errors: [{
        provider: "anytokens",
        error: `OCR model ${config.model} is not vision-capable; refusing to send an image`,
      }],
    };
  }
  if (!config.apiKey) {
    return {
      success: false,
      errors: [{ provider: "anytokens", error: "API key not configured" }],
    };
  }

  const startTime = Date.now();
  try {
    const response = await fetch(config.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        max_tokens: 4096,
        messages: [{
          role: "user",
          content: [
            {
              type: "image_url",
              image_url: { url: `data:image/jpeg;base64,${imageBase64}` },
            },
            {
              type: "text",
              text: "??????????????????????????????",
            },
          ],
        }],
      }),
      signal: AbortSignal.timeout(config.timeoutMs),
    });

    const latency = Date.now() - startTime;
    if (!response.ok) {
      const errorText = await response.text().catch(() => "Unknown error");
      return {
        success: false,
        errors: [{
          provider: "anytokens",
          error: `HTTP ${response.status}: ${errorText}`,
          statusCode: response.status,
        }],
      };
    }

    const data = await response.json();
    const rawText = extractOpenAiMessageText(data).trim();
    if (!rawText) {
      return {
        success: false,
        errors: [{ provider: "anytokens", error: "Empty OCR result" }],
      };
    }
    return {
      success: true,
      text: cleanOcrText(rawText),
      provider: "anytokens",
      model: config.model,
      latency,
      errors: [],
    };
  } catch (error) {
    return {
      success: false,
      errors: [{
        provider: "anytokens",
        error: error instanceof Error ? error.message : String(error),
      }],
    };
  }
}

export async function performOCR(imageBase64: string): Promise<OCRResult> {
  const allErrors: OCRError[] = [];

  // Try SiliconFlow first
  const sfResult = await callSiliconFlow(imageBase64);
  if (sfResult.success) {
    return sfResult;
  }
  allErrors.push(...sfResult.errors);

  // Fallback to MiniMax
  const mmResult = await callMiniMax(imageBase64);
  if (mmResult.success) {
    return { ...mmResult, errors: allErrors }; // Include SF errors for logging
  }
  allErrors.push(...mmResult.errors);

  // Final fallback to AnyTokens
  const anyTokensResult = await callAnyTokens(imageBase64);
  if (anyTokensResult.success) {
    return { ...anyTokensResult, errors: allErrors };
  }
  allErrors.push(...anyTokensResult.errors);

  // All providers failed
  return {
    success: false,
    errors: allErrors,
  };
}
