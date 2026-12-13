import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";
import { POLL_TIERS } from "@/lib/poll-tier";
import {
  readRuntimeStatSnapshot,
  runtimeStatsSettingKey,
} from "@/lib/runtime-stats";

export async function GET() {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const settings = await prisma.systemSettings.findMany();
    const settingsMap = settings.reduce((acc, s) => {
      acc[s.key] = s.value;
      return acc;
    }, {} as Record<string, string>);

    // runtime-stats 现在优先写 Redis，SystemSettings 每分钟才刷新一次。
    // 管理页读的是这个接口，所以叠加一份 Redis 最新值，避免页面显示
    // 「一分钟前」的旧数。Redis 不可用时保持数据库里的兜底值不变。
    const fresh = await Promise.all(
      POLL_TIERS.map(async (tier) => [tier, await readRuntimeStatSnapshot(tier)] as const),
    );
    for (const [tier, snapshot] of fresh) {
      if (snapshot) {
        settingsMap[runtimeStatsSettingKey(tier)] = JSON.stringify(snapshot);
      }
    }

    return Response.json(settingsMap);
  } catch (error) {
    console.error("Failed to fetch settings:", error);
    return new Response("Failed to fetch", { status: 500 });
  }
}

export async function PUT(req: Request) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { key, value } = await req.json();

    if (!key || typeof key !== "string") {
      return new Response("Invalid key", { status: 400 });
    }

    const setting = await prisma.systemSettings.upsert({
      where: { key },
      update: { value },
      create: { key, value },
    });

    return Response.json(setting);
  } catch (error) {
    console.error("Failed to update setting:", error);
    return new Response("Failed to update", { status: 500 });
  }
}