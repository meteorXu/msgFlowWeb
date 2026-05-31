const { PrismaClient } = require("@prisma/client");
const fs = require("fs");
const path = require("path");

async function importChannels() {
  const prisma = new PrismaClient();

  try {
    // Read sync_config.json (from msgflowtrading parent directory)
    const configPath = path.join(__dirname, "..", "..", "msgflowtrading", "sync_config.json");
    const configData = fs.readFileSync(configPath, "utf-8");
    // Remove BOM if present
    const cleanData = configData.replace(/^﻿/, "");
    const config = JSON.parse(cleanData);

    const tasks = config.tasks || [];
    console.log(`Found ${tasks.length} channels to import`);

    let imported = 0;
    let skipped = 0;

    for (const task of tasks) {
      const groupName = task.group_name;
      const chatIds = task.chat_ids || [];

      // Convert chat_ids to JSON string
      let feishuChatIds;
      if (typeof chatIds === "string") {
        feishuChatIds = chatIds;
      } else if (Array.isArray(chatIds)) {
        // Check if array of strings or objects
        if (chatIds.length > 0 && typeof chatIds[0] === "string") {
          feishuChatIds = chatIds.join(",");
        } else {
          // Array of objects with chat_id and chat_group_name
          feishuChatIds = JSON.stringify(chatIds);
        }
      } else {
        feishuChatIds = String(chatIds);
      }

      // Check if channel already exists
      const existing = await prisma.channel.findFirst({
        where: { name: groupName },
      });

      if (existing) {
        console.log(`Skipping "${groupName}" - already exists`);
        skipped++;
        continue;
      }

      // Create channel with default icon based on group name
      const icon = getIconForChannel(groupName);

      await prisma.channel.create({
        data: {
          name: groupName,
          description: `Imported from sync_config.json`,
          icon: icon,
          feishuChatIds: feishuChatIds,
          monthlyCost: 10,
          isActive: task.enable !== false,
        },
      });

      console.log(`Imported: ${groupName}`);
      imported++;
    }

    console.log(`\nImport complete!`);
    console.log(`Imported: ${imported}`);
    console.log(`Skipped: ${skipped}`);
  } catch (error) {
    console.error("Import error:", error);
  } finally {
    await prisma.$disconnect();
  }
}

function getIconForChannel(name) {
  const iconMap = {
    "花月痕": "🌸",
    "小猎豹": "🐆",
    "私募机构圈": "🏢",
    "潘凤": "⚔️",
    "猫十三": "🐱",
    "打赏大V合集": "⭐",
    "杰哥进阶": "📈",
    "复盘哥": "📊",
    "市场消息合集": "📰",
    "大师兄": "🎓",
    "震哥": "⚡",
    "大成路": "🛣️",
    "宏观消息": "🌐",
  };
  return iconMap[name] || "📢";
}

importChannels();