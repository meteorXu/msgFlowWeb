import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanPromotionalContent,
  getIngestRequestMetrics,
  isPromotionalContent,
  prepareIngestMessages,
  shouldApplyImageStatusUpdate,
} from "@/lib/ingest-service";

test("getIngestRequestMetrics counts structured links and images", () => {
  const metrics = getIngestRequestMetrics([
    { feishuMsgId: "m1", content: "hello" },
    { feishuMsgId: "m2", images: [{ imageKey: "img-1" }] },
    { feishuMsgId: "m3", links: [{ url: "https://example.com/a" }] },
  ]);

  assert.deepEqual(metrics, {
    total: 3,
    withLinks: 1,
    withImages: 1,
  });
});

test("promotional content matching is stable across repeated global regex tests", () => {
  const content = "加微信 abc1234 查看更多";

  assert.equal(isPromotionalContent(content), true);
  assert.equal(isPromotionalContent(content), true);
});

test("cleanPromotionalContent removes known promo fragments and trims content", () => {
  assert.equal(cleanPromotionalContent(" 今日观点 加微信 abc1234 "), "今日观点");
  assert.equal(cleanPromotionalContent("今日观点 加小植物微信：prp7878"), "今日观点");
});

test("prepareIngestMessages cleans, filters, and deduplicates by feishuMsgId", () => {
  const prepared = prepareIngestMessages([
    { feishuMsgId: "m1", content: "正文 加微信 abc1234", createdAt: "2026-06-20T09:30:00.000Z" },
    { feishuMsgId: "m1", content: "重复保留后者" },
    { feishuMsgId: "m2", content: "", images: [{ imageKey: "img-1", ocrText: "OCR 微信:abc", ocrStatus: "success" }] },
    { feishuMsgId: "m3", content: "" },
  ]);

  assert.equal(prepared.cleanedCount, 2);
  assert.equal(prepared.uniqueMessages.length, 2);
  assert.equal(prepared.uniqueMessages[0].feishuMsgId, "m1");
  assert.equal(prepared.uniqueMessages[0].content, "重复保留后者");
  assert.equal(prepared.uniqueMessages[1].feishuMsgId, "m2");
  assert.equal(prepared.uniqueMessages[1].imageEntries[0].ocrText, "OCR");
});

test("shouldApplyImageStatusUpdate only promotes terminal failed when row is still pending", () => {
  assert.equal(shouldApplyImageStatusUpdate("pending", "failed", ""), true);
  assert.equal(shouldApplyImageStatusUpdate("failed", "failed", ""), false);
  assert.equal(shouldApplyImageStatusUpdate("success", "failed", "已有文本"), false);
});

test("shouldApplyImageStatusUpdate keeps success overwrites when text is still empty", () => {
  assert.equal(shouldApplyImageStatusUpdate("pending", "success", ""), true);
  assert.equal(shouldApplyImageStatusUpdate("success", "success", "已有文本"), false);
});
