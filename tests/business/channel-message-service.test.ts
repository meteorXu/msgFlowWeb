import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFeedSignalContexts,
  mapContentMessage,
  mapFeedMessage,
  normalizeContentPageParams,
  normalizeFeedPageParams,
} from "@/lib/channel-message-service";
import { normalizeHtmlWhitespace } from "@/lib/text-normalize";

test("normalizeContentPageParams clamps pagination and reads content flags", () => {
  const params = normalizeContentPageParams(new URLSearchParams({
    page: "-1",
    pageSize: "999",
    includeTotal: "1",
    includeOcr: "1",
    messageId: "m1",
  }));

  assert.deepEqual(params, {
    page: 1,
    pageSize: 50,
    includeTotal: true,
    includeOcr: true,
    targetMessageId: "m1",
  });
});

test("normalizeFeedPageParams accepts only valid cursor dates", () => {
  const valid = normalizeFeedPageParams(new URLSearchParams({
    before: "2026-06-20T01:02:03Z",
    messageId: "m9",
  }));
  assert.equal(valid.useCursor, true);
  assert.equal(valid.beforeDate?.toISOString(), "2026-06-20T01:02:03.000Z");
  assert.equal(valid.focusMessageId, "m9");

  const invalid = normalizeFeedPageParams(new URLSearchParams({
    before: "bad",
  }));
  assert.equal(invalid.useCursor, false);
  assert.equal(invalid.beforeDate, null);
  assert.equal(invalid.focusMessageId, null);
});

test("mapContentMessage appends OCR once and hides internal image rows", () => {
  const mapped = mapContentMessage({
    id: "m1",
    content: "hello",
    imagesList: [
      { imageKey: "i1", ocrText: "ocr text" },
      { imageKey: "i2", ocrText: null },
    ],
    links: [{ id: "l1", url: "https://example.com", urlType: "other", fetchStatus: "success" }],
  }, true);

  assert.equal(mapped.id, "m1");
  assert.match(mapped.content, /hello/);
  assert.match(mapped.content, /ocr text/);
  assert.equal(mapped.imagesList, undefined);
  assert.equal(mapped.links?.length, 1);
});

test("mapContentMessage sanitizes malformed attachment urls from historical rows", () => {
  const mapped = mapContentMessage({
    id: "m2",
    content: "hello",
    imagesList: [],
    links: [{
      id: "l2",
      url: "https://pushmedia.oss-cn-beijing.aliyuncs.com/zsxq/20260718/sample.pdf,fileName=sample.pdf",
      urlType: "other",
      fetchStatus: "success",
    }],
  }, false);

  assert.equal(
    mapped.links?.[0]?.url,
    "https://pushmedia.oss-cn-beijing.aliyuncs.com/zsxq/20260718/sample.pdf",
  );
});

test("mapFeedMessage returns legacy feed shape with ISO createdAt", () => {
  assert.deepEqual(mapFeedMessage({
    id: "m1",
    content: "hello",
    images: null,
    createdAt: new Date("2026-06-20T01:02:03Z"),
    imagesList: [{ ocrText: "ocr" }],
  }), {
    id: "m1",
    content: "hello\nocr",
    images: null,
    createdAt: "2026-06-20T01:02:03.000Z",
    imagesList: [],
    // 链接跟消息一起返回 —— 频道流以前完全不读 MessageLink，链接就没了
    links: [],
    // 交易信号在服务端算好，随消息一起返回
    tradingSignal: null,
    tradingHighlights: [],
  });
});

test("mapFeedMessage projects the durable ledger decision and its highlight ranges", () => {
  const mapped = mapFeedMessage({
    id: "m2",
    content: "今天买入北方华创 002371",
    images: null,
    createdAt: new Date("2026-06-20T01:02:03Z"),
    imagesList: [],
    signalDecision: {
      action: "buy",
      matched: ["买入"],
      confidence: 0.92,
    },
  });

  assert.equal(mapped.tradingSignal?.action, "buy");
  assert.ok((mapped.tradingSignal?.matched ?? []).includes("买入"));
  assert.equal(mapped.tradingHighlights.length, 1);
  // 高亮区间是相对归一化后的文本算的（HTML 实体会被折成空格，长度会变），
  // 渲染端 LinkifiedText 做的也是同一套归一化。
  const [range] = mapped.tradingHighlights;
  assert.equal(normalizeHtmlWhitespace(mapped.content).slice(range.start, range.end), "买入");
});

test("mapFeedMessage does not run a second detector when no ledger row exists", () => {
  const mapped = mapFeedMessage({
    id: "m-ledger-missing",
    content: "今天买入北方华创 002371",
    images: null,
    createdAt: new Date("2026-06-20T01:02:03Z"),
    imagesList: [],
  });

  assert.equal(mapped.tradingSignal, null);
  assert.deepEqual(mapped.tradingHighlights, []);
});

test("mapFeedMessage applies human overrides over the ledger decision", () => {
  const base = {
    id: "m-override",
    content: "今天买入北方华创 002371",
    images: null,
    createdAt: new Date("2026-06-20T01:02:03Z"),
    imagesList: [],
    signalDecision: {
      action: "buy" as const,
      matched: ["买入"],
      confidence: 0.92,
    },
  };

  const sell = mapFeedMessage({ ...base, signalOverride: "sell" });
  assert.equal(sell.tradingSignal?.action, "sell");

  const noise = mapFeedMessage({ ...base, signalOverride: "noise" });
  assert.equal(noise.tradingSignal, null);
  assert.deepEqual(noise.tradingHighlights, []);

  const experience = mapFeedMessage({ ...base, signalOverride: "experience" });
  assert.equal(experience.tradingSignal?.action, "experience");
});

test("buildFeedSignalContexts uses chronological predecessors for either feed order", () => {
  const rows = [
    { id: "m4", content: "four", createdAt: new Date("2026-06-20T04:00:00Z"), imagesList: [] },
    { id: "m3", content: "three", createdAt: new Date("2026-06-20T03:00:00Z"), imagesList: [] },
    { id: "m2", content: "two", createdAt: new Date("2026-06-20T02:00:00Z"), imagesList: [] },
    { id: "m1", content: "one", createdAt: new Date("2026-06-20T01:00:00Z"), imagesList: [] },
  ];

  const newestFirst = buildFeedSignalContexts(rows, [], 2);
  const oldestFirst = buildFeedSignalContexts([...rows].reverse(), [], 2);
  assert.deepEqual([...newestFirst.entries()].sort(), [...oldestFirst.entries()].sort());
  assert.equal(newestFirst.get("m4"), "two\nthree");
  assert.equal(newestFirst.get("m1"), "");
});

test("mapFeedMessage carries the message links through", () => {
  // 频道流以前完全不读 MessageLink —— 富文本 href、卡片链接、
  // 语音/文件的下载地址就只落在那张表里，于是链接在频道流里整个消失。
  const mapped = mapFeedMessage({
    id: "m3",
    content: "发了一条语音（39″）： 附件：点击播放 ->",
    images: null,
    createdAt: new Date("2026-06-20T01:02:03Z"),
    imagesList: [],
    links: [{
      id: "l3",
      url: "https://wxresource-1252524126.file.myqcloud.com/appe8ij4ltc1501/sound/abc_1.mp3",
      urlType: "other",
      fetchStatus: "skipped",
    }],
  });

  assert.equal(mapped.links?.length, 1);
  assert.equal(mapped.links?.[0]?.urlType, "other");
});

test("mapFeedMessage sanitizes malformed attachment urls from historical rows", () => {
  const mapped = mapFeedMessage({
    id: "m4",
    content: "hello",
    images: null,
    createdAt: new Date("2026-06-20T01:02:03Z"),
    imagesList: [],
    links: [{
      id: "l4",
      url: "https://pushmedia.oss-cn-beijing.aliyuncs.com/zsxq/20260718/sample.pdf,fileName=sample.pdf",
      urlType: "other",
      fetchStatus: "success",
    }],
  });

  assert.equal(
    mapped.links?.[0]?.url,
    "https://pushmedia.oss-cn-beijing.aliyuncs.com/zsxq/20260718/sample.pdf",
  );
});
