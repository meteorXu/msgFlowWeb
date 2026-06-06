import { NextRequest, NextResponse } from "next/server";
import * as lark from "@larksuiteoapi/node-sdk";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";

const larkClient = new lark.Client({
  appId: process.env.FEISHU_APP_ID!,
  appSecret: process.env.FEISHU_APP_SECRET!,
  appType: lark.AppType.SelfBuild,
  domain: lark.Domain.Feishu,
});

interface ChatIdEntry {
  chat_id: string;
  chat_group_name?: string;
}

function normalizeChatIds(raw: (string | ChatIdEntry)[]): ChatIdEntry[] {
  return raw.map((item) => (typeof item === "string" ? { chat_id: item } : item));
}

function toUnixSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

async function fetchMessages(
  chatId: string,
  startTime?: number,
  endTime?: number,
  pageToken?: string
): Promise<{ items: any[]; hasMore: boolean; pageToken: string | null }> {
  try {
    const params: Record<string, any> = {
      container_id_type: "chat",
      container_id: chatId,
      sort_type: "ByCreateTimeAsc",
      page_size: 50,
    };
    if (startTime) params.start_time = String(startTime);
    if (endTime) params.end_time = String(endTime);
    if (pageToken) params.page_token = pageToken;

    const res = await (larkClient.im.message as any).list({ params });
    const data = res.data as any;
    return {
      items: data?.items || [],
      hasMore: data?.has_more || false,
      pageToken: data?.page_token || null,
    };
  } catch (e: any) {
    console.error("fetchMessages error:", e?.msg || e?.message || e);
    return { items: [], hasMore: false, pageToken: null };
  }
}

function parseContent(content: string): string {
  try {
    const obj = JSON.parse(content);
    if (obj.text) return obj.text;
    if (obj.i18n_text) return obj.i18n_text.text;
    if (Array.isArray(obj.content)) {
      return obj.content.map((c: any) => (c.tag === "text" ? c.text || "" : "")).join("").trim();
    }
  } catch {}
  return content;
}

function parseFeishuTime(createTime: string): Date {
  const ts = parseInt(createTime);
  return new Date(ts * 1000);
}

const GLOBAL_FILTERS = [
  "防断更+微信：522513733一手订阅",
  "522513733",
  "小植物",
  "1980845116",
  "非小植物群随机出坑票跌停",
  "prp7878",
  "这张图片中的文字内容如下",
  "红色水印",
  "图片中没有文字",
  "该图片中没有文字",
];

async function getLastSyncTime(channelId: string): Promise<Date | null> {
  const log = await prisma.syncLog.findFirst({
    where: { channelId, status: "success", messageCount: { gt: 0 } },
    orderBy: { finishedAt: "desc" },
  });
  return log?.finishedAt || null;
}

const SYNC_BATCH_SIZE = 200;

async function flushSyncBatch(
  batch: { channelId: string; feishuMsgId: string; content: string; images: string | null; createdAt: Date }[],
  channelName: string,
  groupName: string
): Promise<{ inserted: number; error: string | null }> {
  if (batch.length === 0) return { inserted: 0, error: null };
  try {
    const result = await prisma.message.createMany({
      data: batch,
      skipDuplicates: true,
    });
    if (result.count > 0) {
      console.log(`[Sync] ${channelName}/${groupName}: +${result.count} messages`);
    }
    return { inserted: result.count, error: null };
  } catch (e: any) {
    return { inserted: 0, error: e?.message || "Unknown error" };
  }
}

async function syncChannel(channel: {
  id: string;
  name: string;
  icon: string | null;
  feishuChatIds: string;
  initTime: string | null;
}): Promise<{ newCount: number; error: string | null }> {
  const chatIds = normalizeChatIds(JSON.parse(channel.feishuChatIds));
  let totalNew = 0;
  let lastError: string | null = null;

  for (const entry of chatIds) {
    const chatId = entry.chat_id;
    const groupName = entry.chat_group_name || channel.name;

    let startTime: number;
    if (channel.initTime) {
      const normalized = channel.initTime.replace(" ", "T");
      const d = new Date(normalized);
      startTime = isNaN(d.getTime()) ? toUnixSeconds(new Date(Date.now() - 30 * 60 * 1000)) : toUnixSeconds(d);
    } else {
      const lastSync = await getLastSyncTime(channel.id);
      startTime = lastSync ? toUnixSeconds(lastSync) : toUnixSeconds(new Date(Date.now() - 30 * 60 * 1000));
    }

    console.log(`[Sync] ${channel.name}/${groupName} start_time=${startTime} (${new Date(startTime * 1000).toISOString()})`);

    let pageToken: string | undefined;
    let hasMore = true;
    let batch: { channelId: string; feishuMsgId: string; content: string; images: string | null; createdAt: Date }[] = [];

    while (hasMore) {
      const { items, hasMore: hm, pageToken: pt } = await fetchMessages(chatId, startTime, undefined, pageToken);
      hasMore = hm;
      pageToken = pt ?? undefined;

      if (items.length === 0) break;

      let stopPaging = false;
      for (const msg of items) {
        const msgTime = parseFeishuTime(msg.create_time);
        if (msgTime < new Date(startTime * 1000)) {
          hasMore = false;
          stopPaging = true;
          break;
        }

        const content = parseContent(msg.body?.content || "");
        if (GLOBAL_FILTERS.some((f) => content.includes(f))) continue;

        batch.push({
          channelId: channel.id,
          feishuMsgId: msg.message_id,
          content,
          images: null,
          createdAt: msgTime,
        });

        if (batch.length >= SYNC_BATCH_SIZE) {
          const { inserted, error } = await flushSyncBatch(batch, channel.name, groupName);
          totalNew += inserted;
          if (error) lastError = error;
          batch = [];
        }
      }

      if (stopPaging) break;
      if (!hasMore || !pageToken) break;
    }

    if (batch.length > 0) {
      const { inserted, error } = await flushSyncBatch(batch, channel.name, groupName);
      totalNew += inserted;
      if (error) lastError = error;
    }
  }

  return { newCount: totalNew, error: lastError };
}

export async function POST(req: NextRequest) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const { channelId } = body;

  const channels = channelId
    ? await prisma.channel.findMany({ where: { id: channelId, isActive: true } })
    : await prisma.channel.findMany({ where: { isActive: true } });

  console.log(`[Sync] Starting sync for ${channels.length} channels`);

  const results: { channelId: string; channelName: string; newCount: number; error: string | null }[] = [];

  for (const ch of channels) {
    const syncLog = await prisma.syncLog.create({
      data: { channelId: ch.id, status: "running", messageCount: 0, startedAt: new Date() },
    });

    console.log(`[Sync] Syncing channel: ${ch.name}`);
    const { newCount, error } = await syncChannel(ch);

    await prisma.syncLog.update({
      where: { id: syncLog.id },
      data: {
        status: error && newCount === 0 ? "error" : "success",
        messageCount: newCount,
        finishedAt: new Date(),
        errorMessage: error,
      },
    });

    results.push({ channelId: ch.id, channelName: ch.name, newCount, error });
    console.log(`[Sync] ${ch.name}: ${newCount} new, error: ${error}`);
  }

  const totalNew = results.reduce((sum, r) => sum + r.newCount, 0);
  return NextResponse.json({ message: "Sync completed", totalNew, results });
}

export async function GET() {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const stats = await prisma.$queryRaw<
    {
      channelId: string;
      name: string;
      icon: string | null;
      messageCount: bigint;
      lastSync: Date | null;
    }[]
  >`
    SELECT
      c.id AS "channelId",
      c.name,
      c.icon,
      COALESCE(ms."messageCount", 0)::bigint AS "messageCount",
      sl."lastSync"
    FROM "Channel" c
    LEFT JOIN (
      SELECT "channelId", COUNT(*) AS "messageCount"
      FROM "Message"
      GROUP BY "channelId"
    ) ms ON ms."channelId" = c.id
    LEFT JOIN (
      SELECT "channelId", MAX("finishedAt") AS "lastSync"
      FROM "SyncLog"
      WHERE "finishedAt" IS NOT NULL
      GROUP BY "channelId"
    ) sl ON sl."channelId" = c.id
    WHERE c."isActive" = true
    ORDER BY c.weight DESC, c."createdAt" ASC
  `;

  return NextResponse.json(stats.map((s) => ({
    channelId: s.channelId,
    name: s.name,
    icon: s.icon,
    messageCount: Number(s.messageCount),
    lastSync: s.lastSync,
  })));
}
