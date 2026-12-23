import assert from "node:assert/strict";
import test from "node:test";

import {
  cleanPromotionalContent,
  getIngestRequestMetrics,
  parseIngestedAt,
  planImageOcrPropagation,
  isPromotionalContent,
  prepareIngestMessages,
  resolveIngestTransactionTimeoutMs,
  shouldApplyImageStatusUpdate,
  terminalFailureContentUpdate,
  toBeijingWallClock,
} from "@/lib/ingest-service";
import { appendUniqueOcrText, reflowOcrText, stripHtmlMarkup } from "@/lib/text-normalize";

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

test("appendUniqueOcrText drops the trailing image marker of a message that has images", () => {
  // 飞书把「图片」占位符追加在正文行尾（同一行），采集端入库前已清；
  // 这里再兜一层，历史数据在展示层立刻就干净了。
  const merged = appendUniqueOcrText("荷兰首相称出口限制图片", ["图里的正文"]);
  assert.equal(merged, "荷兰首相称出口限制\n图里的正文");
});

test("appendUniqueOcrText keeps a normal 图片 that is not an image placeholder", () => {
  // 没有 OCR 文字 → 这条消息没有图 → 正文里的「图片」是正常中文
  assert.equal(appendUniqueOcrText("他给我发了一张图片", []), "他给我发了一张图片");
  // 有图，但「一张图片」是量词搭配，也不能删
  assert.equal(appendUniqueOcrText("他给我发了一张图片", ["图里的正文"]), "他给我发了一张图片\n图里的正文");
});

test("ingest transaction timeout defaults safely and accepts an explicit bound", () => {
  assert.equal(resolveIngestTransactionTimeoutMs(undefined), 15_000);
  assert.equal(resolveIngestTransactionTimeoutMs("20000"), 20_000);
  assert.equal(resolveIngestTransactionTimeoutMs("not-a-number"), 15_000);
  assert.equal(resolveIngestTransactionTimeoutMs("1000"), 5_000);
  assert.equal(resolveIngestTransactionTimeoutMs("999999"), 60_000);
});

test("promotional content matching is stable across repeated global regex tests", () => {
  const content = "prp7878";

  assert.equal(isPromotionalContent(content), true);
  assert.equal(isPromotionalContent(content), true);
});

test("cleanPromotionalContent removes html image placeholders and promo fragments", () => {
  const content =
    '<div style="text-align: center;"><img src="imgs/img_in_chart_box_306_1_1440_533.jpg" alt="Image" width="64%" /></div> 正文内容\n收起 | 旋转 | 查看大图';

  assert.equal(cleanPromotionalContent(content), "正文内容");
});

test("stripHtmlMarkup keeps readable text and removes presentation markup", () => {
  const content =
    '<div style="text-align: center;"><span class="authorname ">作者</span><br><strong>标题</strong></div>';

  assert.equal(stripHtmlMarkup(content), "作者\n标题");
});

test("stripHtmlMarkup drops non-content nodes and preserves anchor urls", () => {
  const content =
    '<style>.authorname { font-size: 12px; }</style><p>正文&nbsp;&amp;&nbsp;说明</p>' +
    '<a class="link" href="https://example.com/a">打开</a><img src="imgs/a.jpg" alt="Image">';

  assert.equal(stripHtmlMarkup(content), "正文 & 说明\nhttps://example.com/a 打开");
});

test("stripHtmlMarkup preserves semantic text from Feishu self-closing tags", () => {
  const content =
    '<e type="text_bold" title="%E5%8D%8A%E5%B9%B4%E6%8A%A5%E5%91%8A" />' +
    '<e type="hashtag" title="%23%E6%B6%B2%E5%86%B7%23" />' +
    '<e type="web" href="https%3A%2F%2Fexample.com%2Fa" title="%E6%96%87%E7%AB%A0" />';

  assert.equal(stripHtmlMarkup(content), "半年报告 #液冷# 文章");
});

test("appendUniqueOcrText removes Feishu placeholder before adding OCR text", () => {
  assert.equal(
    appendUniqueOcrText("请升级至最新版本客户端，以查看内容", ["图片里的真实正文"]),
    "图片里的真实正文",
  );
  assert.equal(
    appendUniqueOcrText("来源\n请升级至最新版本客户端，以查看内容\n", []),
    "来源",
  );
});

test("ingest cleaning removes Feishu placeholder while preserving real text", () => {
  assert.equal(
    cleanPromotionalContent("请升级至最新版本客户端，以查看内容"),
    "",
  );
  assert.equal(
    cleanPromotionalContent("来源\n请升级至最新版本客户端，以查看内容\n真实正文"),
    "来源\n真实正文",
  );
});

test("terminal image failure clears only Feishu placeholder lines from stored content", () => {
  assert.equal(
    terminalFailureContentUpdate("来源\n请升级至最新版本客户端，以查看内容", true),
    "来源",
  );
  assert.equal(
    terminalFailureContentUpdate("请升级至最新版本客户端，以查看内容", true),
    "",
  );
  assert.equal(terminalFailureContentUpdate("真实正文", true), null);
  assert.equal(
    terminalFailureContentUpdate("请升级至最新版本客户端，以查看内容", false),
    null,
  );
});

test("cleanPromotionalContent strips encoded and nested html markup", () => {
  assert.equal(
    cleanPromotionalContent("&lt;div&gt;&lt;span class=\"authorname\"&gt;正文&lt;/span&gt;&lt;/div&gt;"),
    "正文",
  );
});

test("prepareIngestMessages cleans, filters, and deduplicates by feishuMsgId", () => {
  const prepared = prepareIngestMessages([
    { feishuMsgId: "m1", content: "hello prp7878", createdAt: "2026-06-20T09:30:00.000Z" },
    { feishuMsgId: "m1", content: "duplicate keep", createdAt: "2026-06-20T09:31:00.000Z" },
    { feishuMsgId: "m2", content: "", images: [{ imageKey: "img-1", ocrText: "OCR prp1234", ocrStatus: "success" }] },
    {
      feishuMsgId: "m3",
      content:
        '<div style="text-align: center;"><img src="imgs/img_in_image_box_1_2_3_4.jpg" alt="Image" width="64%" /></div>正文',
    },
  ]);

  assert.equal(prepared.cleanedCount, 2);
  assert.equal(prepared.uniqueMessages.length, 3);
  assert.equal(prepared.uniqueMessages[0].feishuMsgId, "m1");
  assert.equal(prepared.uniqueMessages[0].content, "duplicate keep");
  assert.equal(prepared.uniqueMessages[1].feishuMsgId, "m2");
  assert.equal(prepared.uniqueMessages[1].imageEntries[0].ocrText, "OCR");
  assert.equal(prepared.uniqueMessages[2].feishuMsgId, "m3");
  assert.equal(prepared.uniqueMessages[2].content, "正文");
});

test("reflowOcrText joins narrow-column lines that were cut mid-sentence", () => {
  // 竖屏截图里的正文是一列窄字，OCR 照着列宽断行，断点常常落在词中间。
  const ocr = [
    "浮光若尘 21秒前 17 阅读",
    "",
    "科技这条逻辑链，根子终究要落到国产",
    "算力上。没有充足的算力供给，高端大模型",
    "的迭代训练就是无源之水。我们可以看到，",
    "国内大模型已经有很长一段时间缺少重量级",
    "版本更新。高端模型迟迟无法突破，科技的",
    "跨越式发展就无从谈起。",
  ].join("\n");

  const reflowed = reflowOcrText(ocr);

  assert.equal(
    reflowed,
    [
      "浮光若尘 21秒前 17 阅读",
      "",
      "科技这条逻辑链，根子终究要落到国产算力上。没有充足的算力供给，高端大模型的迭代训练就是无源之水。我们可以看到，国内大模型已经有很长一段时间缺少重量级版本更新。高端模型迟迟无法突破，科技的跨越式发展就无从谈起。",
    ].join("\n")
  );
});

test("reflowOcrText keeps a speaker header with seconds on its own line", () => {
  const ocr = "\u5929\u5730\u7384\u9ec4 12-08 19:10:58\n\u65b0\u624b\u5982\u679c\u76f4\u63a5\u8fdb\u8fd9\u91cc\uff0c\u771f\u662f\u5e78\u8fd0";
  assert.equal(reflowOcrText(ocr), ocr);
});

test("reflowOcrText leaves tables, lists and English alone", () => {
  // 表格（制表符）、条目列表、英文短行 —— 接起来反而毁了结构。
  const table = "证券代码\t公司简称\t市值\n600000\t浦发银行\t100亿";
  assert.equal(reflowOcrText(table), table);

  const list = "1. 第一条\n2. 第二条\n3. 第三条";
  assert.equal(reflowOcrText(list), list);

  const english = "Big Gap up this morning. U\nOpen · by @Nostradamus · P";
  assert.equal(reflowOcrText(english), english);
});

test("reflowOcrText keeps a label on its own line", () => {
  const ocr = "事件：\n根据11月27日，港交所披露的文件显示，FMR Limited 增持\n金斯瑞生物科技";
  assert.equal(
    reflowOcrText(ocr),
    "事件：\n根据11月27日，港交所披露的文件显示，FMR Limited 增持金斯瑞生物科技"
  );
});

test("appendUniqueOcrText reflows narrow OCR text before merging", () => {
  const merged = appendUniqueOcrText("正文", ["中国人民银行警告不确定性上升，承诺提\n供充足流动性"]);
  assert.equal(merged, "正文\n中国人民银行警告不确定性上升，承诺提供充足流动性");
});

test("shouldApplyImageStatusUpdate only promotes terminal failed when row is still pending", () => {
  assert.equal(shouldApplyImageStatusUpdate("pending", "failed", ""), true);
  assert.equal(shouldApplyImageStatusUpdate("failed", "failed", ""), false);
  assert.equal(shouldApplyImageStatusUpdate("success", "failed", "宸叉湁鏂囨湰"), false);
});

test("shouldApplyImageStatusUpdate keeps success overwrites when text is still empty", () => {
  assert.equal(shouldApplyImageStatusUpdate("pending", "success", ""), true);
  assert.equal(shouldApplyImageStatusUpdate("success", "success", "宸叉湁鏂囨湰"), false);
});

test("planImageOcrPropagation gives one image's OCR text to every message referencing it", () => {
  // 同一张图被两条消息引用（飞书回复引用原图），
  // 识别结果落在其中一条上，另一条必须补上 —— 否则那条消息永远没有图上的文字。
  const propagation = planImageOcrPropagation(
    [
      { messageId: "m-1", imageKey: "img-1", ocrText: "图上的正文", ocrStatus: "success" },
      { messageId: "m-2", imageKey: "img-1", ocrText: null, ocrStatus: "pending" },
    ],
    [
      { messageId: "m-1", imageKey: "img-1", ocrStatus: "success", ocrText: "图上的正文" },
      { messageId: "m-2", imageKey: "img-1", ocrStatus: "pending", ocrText: null },
    ],
  );

  assert.deepEqual(propagation, [
    { messageId: "m-2", imageKey: "img-1", ocrText: "图上的正文", ocrStatus: "success" },
  ]);
});

test("planImageOcrPropagation shares a deleted resource with every message referencing it", () => {
  // 资源没了就是没了 —— 同一张图在别的消息上已经「资源已删」，
  // 这些消息不该永远挂在 pending 上。
  const propagation = planImageOcrPropagation(
    [{ messageId: "m-2", imageKey: "img-1", ocrText: null, ocrStatus: "pending" }],
    [
      { messageId: "m-1", imageKey: "img-1", ocrStatus: "resource_deleted", ocrText: null },
      { messageId: "m-2", imageKey: "img-1", ocrStatus: "pending", ocrText: null },
    ],
  );

  assert.deepEqual(propagation, [
    { messageId: "m-2", imageKey: "img-1", ocrStatus: "resource_deleted" },
  ]);
});

test("planImageOcrPropagation never overwrites a successful row with a deleted resource", () => {
  const propagation = planImageOcrPropagation(
    [{ messageId: "m-2", imageKey: "img-1", ocrText: null, ocrStatus: "resource_deleted" }],
    [
      { messageId: "m-1", imageKey: "img-1", ocrStatus: "success", ocrText: "已经识别好的文字" },
      { messageId: "m-2", imageKey: "img-1", ocrStatus: "pending", ocrText: null },
    ],
  );

  // 有文字就以文字为准 —— 识别成功是事实，资源删除不是。
  assert.deepEqual(propagation, [
    { messageId: "m-2", imageKey: "img-1", ocrText: "已经识别好的文字", ocrStatus: "success" },
  ]);
});

test("planImageOcrPropagation inherits text already stored for another message", () => {
  // 这次上报的是新消息（图还没识别），但同一张图在别的消息上早就识别好了。
  const propagation = planImageOcrPropagation(
    [{ messageId: "m-2", imageKey: "img-1", ocrText: null, ocrStatus: "pending" }],
    [
      { messageId: "m-1", imageKey: "img-1", ocrStatus: "success", ocrText: "早已识别好的文字" },
      { messageId: "m-2", imageKey: "img-1", ocrStatus: "pending", ocrText: null },
    ],
  );

  assert.deepEqual(propagation, [
    { messageId: "m-2", imageKey: "img-1", ocrText: "早已识别好的文字", ocrStatus: "success" },
  ]);
});

test("planImageOcrPropagation leaves untouched images alone", () => {
  const propagation = planImageOcrPropagation(
    [{ messageId: "m-1", imageKey: "img-1", ocrText: null, ocrStatus: "pending" }],
    [{ messageId: "m-1", imageKey: "img-1", ocrStatus: "pending", ocrText: null }],
  );

  assert.deepEqual(propagation, []);
});

test("cleanPromotionalContent never touches a url", () => {
  // 推广文案的清洗规则里有一条匹配 "prp" 加数字 —— 它会命中 URL 内部，
  // 把链接改掉样。链接必须原样保留。
  assert.equal(
    cleanPromotionalContent("看 https://x.com/prp123 这个"),
    "看 https://x.com/prp123 这个",
  );
  assert.equal(
    cleanPromotionalContent("https://x.com/news?a=1&b=2 保留"),
    "https://x.com/news?a=1&b=2 保留",
  );
  // 网页侧的推广规则里没有「一手订阅」——那是采集侧的过滤词（content_filter），
  // 所以这里原样留着才对；关键还是链接没被动过。
  assert.equal(
    cleanPromotionalContent("一手订阅 https://q.com/p 结束"),
    "一手订阅 https://q.com/p 结束",
  );
});
test("prepareIngestMessages stores the message time as Beijing wall-clock, not the UTC instant", () => {
  // A Feishu message sent at Beijing 09:34 has create_time equal to 01:34 UTC.
  // The crawler reports it as a UTC ISO string; the stored wall clock must be
  // Beijing 09:34, not 01:34, so the intraday / paper replay prices it against
  // the real 09:34 one-minute bar.
  const prepared = prepareIngestMessages([
    { feishuMsgId: "tz1", content: "持仓都取关", createdAt: "2026-12-22T01:34:00.000Z" },
  ]);
  const stored = prepared.uniqueMessages[0]!.createdAt;
  // 01:34 UTC + 8h = 09:34 Beijing wall-clock.
  assert.equal(stored.getTime(), new Date("2026-12-22T09:34:00.000Z").getTime());
});

test("toBeijingWallClock shifts an absolute instant by eight hours", () => {
  const instant = new Date("2026-12-22T01:33:53.000Z");
  assert.equal(toBeijingWallClock(instant).getTime(), instant.getTime() + 8 * 3_600_000);
});

test("parseIngestedAt converts the crawl instant to Beijing wall-clock and tolerates bad input", () => {
  const parsed = parseIngestedAt("2026-12-22T01:34:00.000Z");
  assert.ok(parsed);
  assert.equal(parsed.getTime(), new Date("2026-12-22T09:34:00.000Z").getTime());
  assert.equal(parseIngestedAt("not-a-date"), null);
  assert.equal(parseIngestedAt(null), null);
});
