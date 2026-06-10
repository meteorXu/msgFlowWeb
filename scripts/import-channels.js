const { PrismaClient } = require("@prisma/client");
const fs = require("fs");
const path = require("path");

async function importChannels() {
  const prisma = new PrismaClient();

  try {
    const localConfigPath = path.join(__dirname, "..", "sync_config.json");
    const tradingConfigPath = path.join(__dirname, "..", "..", "msgflowtrading", "sync_config.json");
    const localConfig = fs.existsSync(localConfigPath) ? readConfig(localConfigPath) : null;
    const tradingConfig = fs.existsSync(tradingConfigPath) ? readConfig(tradingConfigPath) : null;
    const config = chooseImportConfig(localConfig, tradingConfig);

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
          ...(task.channelUuid ? { id: task.channelUuid } : {}),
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
    "大V合集": "⭐",
    "打赏大V合集": "⭐",
    "馨儿": "💗",
    "橙子橙": "🍊",
    "杰哥进阶": "📈",
    "复盘哥": "📊",
    "黑火信息差": "🔥",
    "嗅嗅挖金": "⛏️",
    "市场消息合集": "📰",
    "大师兄": "🎓",
    "震哥": "⚡",
    "大成路": "🛣️",
    "坦途宏观": "🌐",
    "洪灏": "🌊",
    "宏观消息": "🌐",
    "机构信息": "🏛️",
    "机构小密圈": "🗂️",
    "格兰投研": "📚",
    "盘前解读": "🌅",
    "全能的野人": "🧭",
  };
  return iconMap[name] || "📢";
}

function readConfig(configPath) {
  const configData = fs.readFileSync(configPath, "utf-8");
  return JSON.parse(configData.replace(/^\uFEFF/, ""));
}

function chooseImportConfig(localConfig, tradingConfig) {
  const tradingTasks = tradingConfig?.tasks || [];
  if (tradingTasks.some((task) => task.channelUuid)) {
    return tradingConfig;
  }
  if (localConfig) return localConfig;
  if (tradingConfig) return tradingConfig;
  throw new Error("No sync_config.json found");
}

importChannels();
