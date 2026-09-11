const fs = require("fs");
const path = require("path");

function loadEnv(filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const idx = line.indexOf("=");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1);
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

loadEnv(path.join(__dirname, ".env.local"));

const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

async function main() {
  const now = new Date();
  const bj = new Date(now.getTime() + 8 * 3600000);
  const key = `brief_${bj.getUTCFullYear()}${String(bj.getUTCMonth() + 1).padStart(2, "0")}${String(bj.getUTCDate()).padStart(2, "0")}`;
  const row = await prisma.systemSettings.findUnique({ where: { key } });
  console.log(JSON.stringify({ key, brief: row ? row.value : null }, null, 2));

  const channels = await prisma.channel.findMany({
    where: { isActive: true, isListed: true },
    select: { id: true, name: true },
  });
  const selected = channels.filter((r) => /大V合集|大师兄|复盘哥|小猎豹|花月痕|大成路|嗅嗅挖金/i.test(r.name));
  console.log(JSON.stringify({ selected }, null, 2));

  const prev = bj.getUTCDay() === 1 ? 3 : bj.getUTCDay() === 0 ? 2 : 1;
  const start = new Date(Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate() - prev, 18, 0, 0));
  const endScheduled = new Date(Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate(), 9, 30, 0));
  const end = bj.getTime() < endScheduled.getTime() ? now : new Date(endScheduled.getTime() - 8 * 3600000);
  const startIso = new Date(start.getTime() - 8 * 3600000).toISOString();
  const endIso = end.toISOString();
  const out = [];
  for (const ch of selected) {
    const cnt = await prisma.message.count({ where: { channelId: ch.id, createdAt: { gte: new Date(startIso), lt: new Date(endIso) } } });
    out.push({ name: ch.name, count: cnt });
  }
  console.log(JSON.stringify({ startIso, endIso, counts: out }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
}).finally(async () => {
  await prisma.$disconnect();
});
