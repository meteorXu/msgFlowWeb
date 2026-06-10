const { PrismaClient } = require("@prisma/client");
const fs = require("fs");
const path = require("path");

const prisma = new PrismaClient();
const INIT_TIME = "2026-06-05 00:00:00";

const CHANNELS = [
  {
    name: "机构信息",
    oldName: "机构研报",
    chatId: "oc_63582288d3f981cc3adeb110214d3aea",
    category: "research",
    isListed: false,
    monthlyCost: 0,
    weight: 8,
    icon: "🏛️",
    description: "机构信息",
    retentionDays: 15,
  },
  {
    name: "机构小密圈",
    chatId: "oc_8df9cc48e7efc18e730cf575ccd1bebc",
    category: "research",
    isListed: false,
    monthlyCost: 0,
    weight: 7,
    icon: "🏛️",
    description: "机构小密圈",
    retentionDays: 15,
  },
  {
    name: "黑火信息差",
    chatId: "oc_9c4fca23712a44b7cb228712e2be233f",
    retentionDays: 15,
    category: "research",
    isListed: true,
    monthlyCost: 0,
    weight: 7,
    icon: "🔥",
    description: "黑火信息差",
  },
  {
    name: "嗅嗅挖金",
    chatId: "oc_4ece8a2f7c8a9abdecf6e18960557d4a",
    retentionDays: 15,
    category: "research",
    isListed: true,
    monthlyCost: 0,
    weight: 7,
    icon: "⛏️",
    description: "嗅嗅挖金",
  },
  {
    name: "格兰投研",
    chatId: "oc_59e60fac5df9004879dcb917f48a49d1",
    retentionDays: 15,
    category: null,
    isListed: true,
    monthlyCost: 10,
    weight: 6,
    icon: "📈",
    description: "格兰投研",
  },
  {
    name: "盘前解读",
    chatId: "oc_be6f0e1f0b64526e1d23ca017d5f4030",
    retentionDays: 15,
    category: null,
    isListed: true,
    monthlyCost: 10,
    weight: 6,
    icon: "🌅",
    description: "盘前解读",
  },
  {
    name: "全能的野人",
    chatId: "oc_58e33a4a0624faea8076320f9b907a97",
    retentionDays: 15,
    category: null,
    isListed: true,
    monthlyCost: 10,
    weight: 6,
    icon: "🧭",
    description: "全能的野人",
  },
];

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function taskHasChatId(task, chatId) {
  const chatIds = task.chat_ids || [];
  return chatIds.some((entry) => {
    if (typeof entry === "string") return entry === chatId;
    return entry && entry.chat_id === chatId;
  });
}

async function findReusableChannel(spec) {
  return prisma.channel.findFirst({
    where: {
      OR: [
        { name: spec.name },
        ...(spec.oldName ? [{ name: spec.oldName }] : []),
        { feishuChatIds: { contains: spec.chatId } },
      ],
    },
    orderBy: { createdAt: "asc" },
  });
}

async function ensureChannel(spec) {
  const channel = await findReusableChannel(spec);
  const data = {
    name: spec.name,
    description: spec.description,
    icon: spec.icon,
    feishuChatIds: spec.chatId,
    monthlyCost: spec.monthlyCost,
    weight: spec.weight,
    isActive: true,
    isListed: spec.isListed,
    initTime: INIT_TIME,
    category: spec.category,
  };

  if (channel) {
    return prisma.channel.update({ where: { id: channel.id }, data });
  }
  return prisma.channel.create({ data });
}

function replaceConfigTasks(config, channels, includeUuid) {
  const namesToRemove = new Set(["机构研报", ...CHANNELS.map((spec) => spec.name)]);
  const chatIdsToRemove = new Set(CHANNELS.map((spec) => spec.chatId));
  const byName = new Map(channels.map((channel) => [channel.name, channel]));

  config.tasks = (config.tasks || []).filter((task) => {
    if (namesToRemove.has(task.group_name)) return false;
    for (const chatId of chatIdsToRemove) {
      if (taskHasChatId(task, chatId)) return false;
    }
    return true;
  });

  for (const spec of CHANNELS) {
    const task = {
      group_name: spec.name,
      init_time: INIT_TIME,
      chat_ids: [spec.chatId],
      webhooks: [],
      interval_windows: [],
      enable: true,
      fail_count: 0,
    };
    if (includeUuid) task.channelUuid = byName.get(spec.name).id;
    if (spec.retentionDays) {
      task.retention_days = spec.retentionDays;
      task.worker_timeout_sec = 600;
    }
    config.tasks.push(task);
  }
}

async function main() {
  const channels = [];
  for (const spec of CHANNELS) {
    channels.push(await ensureChannel(spec));
  }

  const webConfigPath = path.resolve(__dirname, "..", "sync_config.json");
  const tradingConfigPath = path.resolve(__dirname, "..", "..", "msgflowtrading", "sync_config.json");
  const webConfig = readJson(webConfigPath);

  replaceConfigTasks(webConfig, channels, false);
  writeJson(webConfigPath, webConfig);

  if (fs.existsSync(tradingConfigPath)) {
    const tradingConfig = readJson(tradingConfigPath);
    replaceConfigTasks(tradingConfig, channels, true);
    writeJson(tradingConfigPath, tradingConfig);
  } else {
    console.warn(`Skipped missing trading config: ${tradingConfigPath}`);
  }

  const rows = await prisma.channel.findMany({
    where: { id: { in: channels.map((channel) => channel.id) } },
    select: {
      id: true,
      name: true,
      category: true,
      isListed: true,
      initTime: true,
      feishuChatIds: true,
    },
    orderBy: { name: "asc" },
  });
  console.log(JSON.stringify(rows, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
