// scripts/seed-research-channels.js
// One-shot: creates 机构研报 channel (3 chat_ids bundled) and tags
// 机构研报 + 市场消息合集 with category="research" for the /research page.
// Idempotent — safe to re-run.

const { PrismaClient } = require("@prisma/client");

const RESEARCH_CHAT_IDS = [
  { chat_id: "oc_63582288d3f981cc3adeb110214d3aea", chat_group_name: "机构研报-1" },
  { chat_id: "oc_8df9cc48e7efc18e730cf575ccd1bebc", chat_group_name: "机构研报-2" },
  { chat_id: "oc_59e60fac5df9004879dcb917f48a49d1", chat_group_name: "机构研报-3" },
];

async function main() {
  const prisma = new PrismaClient();
  try {
    // 1) Create 机构研报 (if missing) with all 3 chat_ids bundled
    let jigou = await prisma.channel.findFirst({ where: { name: "机构研报" } });
    if (!jigou) {
      jigou = await prisma.channel.create({
        data: {
          name: "机构研报",
          description: "机构信息渠道,5 天滚动保留(参见 sync_config retention_days)",
          icon: "🏛️",
          feishuChatIds: JSON.stringify(RESEARCH_CHAT_IDS),
          monthlyCost: 0,
          weight: 5,
          isActive: true,
          initTime: "2026-06-04 00:00:00",
          category: "research",
        },
      });
      console.log(`Created 机构研报: ${jigou.id}`);
    } else {
      // ensure category is set even if channel already existed
      if (jigou.category !== "research") {
        jigou = await prisma.channel.update({
          where: { id: jigou.id },
          data: { category: "research" },
        });
        console.log(`Updated 机构研报 -> category=research: ${jigou.id}`);
      } else {
        console.log(`机构研报 already research, id=${jigou.id}`);
      }
    }

    // 2) Tag 黑火信息差 + 嗅嗅挖金 (在 DB 里是独立的 Channel row,
    //    共享 sync_config 的 "市场消息合集" group_name 但在 Channel 表里各占一行)
    for (const targetName of ["黑火信息差", "嗅嗅挖金"]) {
      const ch = await prisma.channel.findFirst({ where: { name: targetName } });
      if (!ch) {
        console.warn(`${targetName} not found — skipping research tag for it`);
        continue;
      }
      if (ch.category === "research") {
        console.log(`${targetName} already research, id=${ch.id}`);
      } else {
        await prisma.channel.update({
          where: { id: ch.id },
          data: { category: "research" },
        });
        console.log(`Updated ${targetName} -> category=research: ${ch.id}`);
      }
    }

    // 3) Sanity: list all research channels
    const all = await prisma.channel.findMany({
      where: { category: "research" },
      select: { id: true, name: true, category: true, feishuChatIds: true },
    });
    console.log("\nResearch channels now:");
    for (const c of all) {
      console.log(`  - ${c.name} (${c.id})`);
      try {
        const ids = JSON.parse(c.feishuChatIds);
        if (Array.isArray(ids)) {
          for (const entry of ids) {
            console.log(`      chat_id=${entry.chat_id} (${entry.chat_group_name || ""})`);
          }
        }
      } catch (_) {
        console.log(`      feishuChatIds=${c.feishuChatIds}`);
      }
    }
  } catch (e) {
    console.error("seed failed:", e);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main();
