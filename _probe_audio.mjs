import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  // 机构信息 chatId from sync_config.json
  const chatId = "oc_63582288d3f981cc3adeb110214d3aea";
  const channels = await prisma.channel.findMany({
    where: { feishuChatIds: { contains: chatId } },
    select: { id: true, name: true, feishuChatIds: true, category: true },
  });
  console.log("[CHANNELS]", channels);

  if (channels.length === 0) {
    // fallback: 名字含"机构"
    const all = await prisma.channel.findMany({
      where: { name: { contains: "机构" } },
      select: { id: true, name: true, feishuChatIds: true, category: true },
      take: 10,
    });
    console.log("[CHANNELS-FALLBACK]", all);
    if (all.length === 0) return;
  }

  const channelIds = channels.map((c) => c.id);
  const channelNames = Object.fromEntries(channels.map((c) => [c.id, c.name]));

  // Find audio links in that channel
  const audioLinks = await prisma.messageLink.findMany({
    where: {
      message: { channelId: { in: channelIds } },
      OR: [
        { url: { contains: ".mp3" } },
        { url: { contains: ".m4a" } },
        { url: { contains: ".wav" } },
        { url: { contains: ".aac" } },
      ],
    },
    select: {
      id: true,
      url: true,
      urlType: true,
      fetchStatus: true,
      createdAt: true,
      message: { select: { id: true, feishuMsgId: true, createdAt: true, content: true } },
      artifacts: {
        where: { kind: { in: ["audio_transcript", "audio_summary"] } },
        select: { id: true, kind: true, status: true, content: true, model: true, finishedAt: true, errorMessage: true },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 10,
  });

  console.log(`[AUDIO-LINKS] count=${audioLinks.length}`);
  for (const l of audioLinks) {
    console.log("---");
    console.log("linkId:", l.id);
    console.log("url:", l.url);
    console.log("createdAt:", l.createdAt);
    console.log("msgId:", l.message.id, "feishu:", l.message.feishuMsgId);
    console.log("channel:", channelNames[l.message.channelId] || l.message.channelId);
    console.log("msgPreview:", l.message.content.slice(0, 80));
    console.log("artifacts:");
    for (const a of l.artifacts) {
      console.log(`  - kind=${a.kind} status=${a.status} model=${a.model} finishedAt=${a.finishedAt}`);
      if (a.errorMessage) console.log(`    err=${a.errorMessage}`);
      if (a.content) console.log(`    contentLen=${a.content.length} preview=${a.content.slice(0, 100)}`);
    }
  }
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
