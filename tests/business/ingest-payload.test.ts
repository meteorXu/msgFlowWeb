import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanLinkUrl,
  hasIngestMessagePayload,
  parseImageEntries,
  parseIngestRequest,
  parseLinkEntries,
} from "@/lib/ingest-payload";

test("parseIngestRequest accepts the v1 envelope", () => {
  const parsed = parseIngestRequest({
    channelId: " channel-1 ",
    messages: [{ feishuMsgId: "m1", content: "hello" }],
  });

  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.channelId, "channel-1");
    assert.equal(parsed.value.messages.length, 1);
  }
});

test("parseIngestRequest rejects missing channel or message array", () => {
  const parsed = parseIngestRequest({ channelId: "", messages: {} });

  assert.equal(parsed.ok, false);
  if (!parsed.ok) {
    assert.equal(parsed.details.hasChannelId, false);
    assert.equal(parsed.details.messagesIsArray, false);
  }
});

test("hasIngestMessagePayload accepts structured-only messages", () => {
  assert.equal(hasIngestMessagePayload({ feishuMsgId: "m1", content: "" }), false);
  assert.equal(hasIngestMessagePayload({
    feishuMsgId: "m2",
    content: "",
    images: [{ imageKey: "img-1", ocrStatus: "pending" }],
  }), true);
  assert.equal(hasIngestMessagePayload({
    feishuMsgId: "m3",
    content: "",
    links: [{ url: "https://example.com/a" }],
  }), true);
});

test("parseImageEntries accepts structured arrays and legacy JSON strings", () => {
  assert.deepEqual(parseImageEntries([
    { imageKey: "img-1", ocrText: "识别文本", ocrStatus: "success" },
    "img-2",
  ]), [
    { imageKey: "img-1", ocrText: "识别文本", ocrStatus: "success" },
    { imageKey: "img-2", ocrText: "", ocrStatus: "pending" },
  ]);

  assert.deepEqual(parseImageEntries(JSON.stringify([
    { imageKey: "img-3", ocrText: "", ocrStatus: "unknown" },
  ])), [
    { imageKey: "img-3", ocrText: "", ocrStatus: "pending" },
  ]);
});

test("parseLinkEntries accepts structured arrays and removes trailing punctuation", () => {
  assert.deepEqual(parseLinkEntries([
    { url: "https://example.com/a)。", urlType: "docx", fetchStatus: "success" },
  ]), [
    {
      url: "https://example.com/a",
      urlType: "docx",
      extractedText: null,
      fetchStatus: "success",
      errorMessage: null,
    },
  ]);
});

test("cleanLinkUrl strips attachment metadata suffix appended to OSS links", () => {
  assert.equal(
    cleanLinkUrl("https://pushmedia.oss-cn-beijing.aliyuncs.com/zsxq/20260718/sample.pdf,fileName=sample.pdf"),
    "https://pushmedia.oss-cn-beijing.aliyuncs.com/zsxq/20260718/sample.pdf",
  );
});
