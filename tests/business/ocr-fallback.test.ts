import assert from "node:assert/strict";
import test from "node:test";
import { performOCR } from "@/lib/ocr-service";

const IMAGE_B64 = "YWJj";

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("OCR falls through SiliconFlow and MiniMax to AnyTokens", async () => {
  const originalFetch = global.fetch;
  const originalEnv = {
    SILICONFLOW_API_KEY: process.env.SILICONFLOW_API_KEY,
    MINIMAX_API_KEY: process.env.MINIMAX_API_KEY,
    MINIMAX_OCR_MODEL: process.env.MINIMAX_OCR_MODEL,
    ANYTOKENS_OCR_API_KEY: process.env.ANYTOKENS_OCR_API_KEY,
    LLM_FIRST_FALLBACK_API_KEY: process.env.LLM_FIRST_FALLBACK_API_KEY,
    ANYTOKENS_OCR_ENDPOINT: process.env.ANYTOKENS_OCR_ENDPOINT,
    ANYTOKENS_OCR_MODEL: process.env.ANYTOKENS_OCR_MODEL,
  };
  process.env.SILICONFLOW_API_KEY = "sf-test-key";
  process.env.MINIMAX_API_KEY = "mm-test-key";
  process.env.MINIMAX_OCR_MODEL = "MiniMax-M3";
  process.env.ANYTOKENS_OCR_API_KEY = "any-test-key";
  process.env.ANYTOKENS_OCR_ENDPOINT = "https://anytokens.test/v1/chat/completions";
  process.env.ANYTOKENS_OCR_MODEL = "MiniMax-M3.1-Flash";

  const calls: Array<{ url: string; body: Record<string, unknown>; headers: Record<string, string> }> = [];
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const url = String(input);
    calls.push({ url, body, headers });
    if (url.includes("siliconflow")) return response({ error: "sf down" }, 502);
    if (url.includes("minimax")) return response({ error: "mm down" }, 502);
    return response({
      choices: [{ message: { content: [{ type: "text", text: "  MSGFLOW 7391  " }] } }],
      usage: { total_tokens: 20 },
    });
  }) as typeof fetch;

  try {
    const result = await performOCR(IMAGE_B64);
    assert.equal(result.success, true);
    assert.equal(result.provider, "anytokens");
    assert.equal(result.model, "MiniMax-M3.1-Flash");
    assert.equal(result.text, "MSGFLOW 7391");
    assert.equal(result.errors.length, 2);
    const any = calls.find((call) => call.url.includes("anytokens"));
    assert.ok(any);
    assert.equal(any.headers.Authorization, "Bearer any-test-key");
    assert.equal(any.body.model, "MiniMax-M3.1-Flash");
    const serialized = JSON.stringify(any.body);
    assert.match(serialized, /data:image\/jpeg;base64,YWJj/);
  } finally {
    global.fetch = originalFetch;
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("AnyTokens rejects text-only OCR models before sending the image", async () => {
  const originalFetch = global.fetch;
  const originalKey = process.env.ANYTOKENS_OCR_API_KEY;
  const originalEndpoint = process.env.ANYTOKENS_OCR_ENDPOINT;
  const originalModel = process.env.ANYTOKENS_OCR_MODEL;
  process.env.ANYTOKENS_OCR_API_KEY = "any-test-key";
  process.env.ANYTOKENS_OCR_ENDPOINT = "https://anytokens.test/v1/chat/completions";
  process.env.ANYTOKENS_OCR_MODEL = "deepseek-v4-pro";

  let anytokensCalled = false;
  global.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("anytokens")) {
      anytokensCalled = true;
      return response({ choices: [{ message: { content: "MSGFLOW 7391" } }] });
    }
    return response({ error: "down" }, 502);
  }) as typeof fetch;

  try {
    const result = await performOCR(IMAGE_B64);
    assert.equal(result.success, false);
    assert.equal(anytokensCalled, false);
    assert.ok(result.errors.some((error) => error.provider === "anytokens" && /not vision-capable/.test(error.error)));
  } finally {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.ANYTOKENS_OCR_API_KEY;
    else process.env.ANYTOKENS_OCR_API_KEY = originalKey;
    if (originalEndpoint === undefined) delete process.env.ANYTOKENS_OCR_ENDPOINT;
    else process.env.ANYTOKENS_OCR_ENDPOINT = originalEndpoint;
    if (originalModel === undefined) delete process.env.ANYTOKENS_OCR_MODEL;
    else process.env.ANYTOKENS_OCR_MODEL = originalModel;
  }
});
