/**
 * ingest-jigou.js - 一次性 ingest 机构研报 3 个 chat 的历史消息到 Postgres。
 *
 * 数据源: sync-worker/_jigou_dump.json(dump_jigou.py 产出)
 * 目标:   prisma Message + MessageImage(走 global_filters,跟生产 webhook 路径一致)
 *
 * 用法:
 *   node scripts/ingest-jigou.js
 *
 * 幂等:feishuMsgId 唯一键,upsert 不会重复。
 */

const { PrismaClient } = require('@prisma/client');
const fs = require('fs');
const path = require('path');

const p = new PrismaClient();
const DUMP_PATH = path.join(__dirname, '..', 'sync-worker', '_jigou_dump.json');

// global_filters from sync_config.json
const FILTERS = {
  keywords: [
    "防断更\\+微信：522513733一手订阅",
    "522513733",
    "小植物",
    "1980845116",
    "非小植物群随机出坑票跌停",
    "prp7878",
    "regex:ID[：:]\\s*\\d+",
    "/n",
    "防断更\\+小植物VX：prp7878",
    "这张图片中的文字内容如下",
    "红色水印",
    "图片中没有文字",
    "该图片中没有文字",
  ],
  url_patterns: [
    "pan.baidu.com",
    "tieba.baidu.com",
    "weibo.com",
    "bilibili.com",
    "douyin.com",
  ],
};

function shouldFilter(content) {
  for (const kw of FILTERS.keywords) {
    if (kw.startsWith("regex:")) {
      const re = new RegExp(kw.slice(6), "i");
      if (re.test(content)) return true;
    } else {
      if (content.includes(kw)) return true;
    }
  }
  for (const dom of FILTERS.url_patterns) {
    if (content.includes(dom)) return true;
  }
  return false;
}

function extractContent(msg) {
  // 跳过 system 消息(群信息变更、加入/退出等)
  if (msg.msg_type === "system") return "";
  const body = msg.body || {};

  // msg_type=text: 纯文本
  if (msg.msg_type === "text" && body.text) return body.text;

  // msg_type=post: 富文本,body.content 是 JSON 字符串
  // 结构: {"title":"...","content":[[{tag,text,...}, ...], ...]}
  if (msg.msg_type === "post" && body.content) {
    try {
      const arr = JSON.parse(body.content);
      const lines = [];
      for (const line of (arr.content || [])) {
        const parts = [];
        for (const node of line) {
          if (node.tag === "text" && node.text) parts.push(node.text);
        }
        if (parts.length) lines.push(parts.join(""));
      }
      const text = lines.join("\n").trim();
      if (text) return text;
      // 退化:title
      if (arr.title) return arr.title;
    } catch {}
  }

  return "";
}

function extractImageKeys(msg) {
  if (msg.msg_type === "system") return [];
  const out = [];
  const atts = msg.attachments || [];
  for (const a of atts) {
    if (a.image_key) out.push(a.image_key);
  }
  const body = msg.body || {};
  if (body.content && typeof body.content === "string" && msg.msg_type === "post") {
    try {
      const arr = JSON.parse(body.content);
      const walk = (nodes) => {
        for (const n of nodes) {
          if (n.tag === "img" && n.image_key) out.push(n.image_key);
          if (n.children) walk(n.children);
        }
      };
      walk(arr.content || []);
    } catch {}
  }
  return [...new Set(out)];
}

async function main() {
  if (!fs.existsSync(DUMP_PATH)) {
    console.error(`[FATAL] dump not found: ${DUMP_PATH}`);
    process.exit(1);
  }
  const dump = JSON.parse(fs.readFileSync(DUMP_PATH, "utf-8"));

  // Find 机构研报 Channel row (id is what we use for Message.channelId)
  const jigou = await p.channel.findFirst({ where: { name: "机构研报" } });
  if (!jigou) {
    console.error("[FATAL] no Channel named '机构研报' in DB");
    process.exit(1);
  }
  console.log(`[INFO] 机构研报 Channel id: ${jigou.id}`);

  let totalInserted = 0;
  let totalFiltered = 0;
  let totalImages = 0;

  for (const block of dump) {
    const chatId = block.chat_id;
    console.log(`\n[CHAT] ${chatId}: ${block.messages.length} raw messages`);

    for (const msg of block.messages) {
      const content = extractContent(msg).trim();
      if (!content) continue;
      if (shouldFilter(content)) {
        totalFiltered++;
        continue;
      }
      // feishu create_time is ms string, convert to Date
      const createdMs = parseInt(msg.create_time);
      const createdAt = new Date(createdMs);

      // upsert Message by feishuMsgId
      const feishuMsgId = msg.message_id;
      const dbMsg = await p.message.upsert({
        where: { feishuMsgId },
        create: {
          feishuMsgId,
          channelId: jigou.id,
          content,
          createdAt,
        },
        update: {}, // no-op
      });
      totalInserted++;

      // Insert images
      const imageKeys = extractImageKeys(msg);
      for (const key of imageKeys) {
        await p.messageImage.upsert({
          where: { imageKey: key },
          create: {
            imageKey: key,
            messageId: dbMsg.id,
            ocrStatus: "pending",
          },
          update: { messageId: dbMsg.id },
        });
        totalImages++;
      }
    }
  }

  console.log(`\n[OK] Inserted ${totalInserted} messages, ${totalImages} images, filtered ${totalFiltered}`);

  // Print channel stats
  const cnt = await p.message.count({ where: { channelId: jigou.id } });
  const oldest = await p.message.findFirst({ where: { channelId: jigou.id }, orderBy: { createdAt: "asc" }, select: { createdAt: true } });
  const newest = await p.message.findFirst({ where: { channelId: jigou.id }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  console.log(`[STATS] 机构研报 now has ${cnt} messages (${oldest?.createdAt?.toISOString()} → ${newest?.createdAt?.toISOString()})`);

  await p.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
