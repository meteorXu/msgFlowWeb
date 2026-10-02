/**
 * KOL对比功能测试脚本
 * 用于验证数据获取和时间计算是否正确
 */

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function beijingMidnightUtc(now: Date = new Date()): Date {
  const bj = new Date(now.getTime() + 8 * 3600_000);
  return new Date(Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate()) - 8 * 3600_000);
}

async function testKolCompare() {
  console.log("=== KOL对比功能测试 ===\n");

  // 1. 测试时间计算
  const now = new Date();
  const since = beijingMidnightUtc(now);
  console.log("当前时间（UTC）:", now.toISOString());
  console.log("北京时间今天00:00（UTC）:", since.toISOString());
  console.log("北京时间（本地）:", new Date(now.getTime() + 8 * 3600_000).toISOString().replace('T', ' ').slice(0, 19));
  console.log("");

  // 2. 获取一个测试用户的订阅
  const user = await prisma.user.findFirst({
    where: {
      email: { contains: "@" }, // 找任意真实用户
    },
    include: {
      subscriptions: {
        where: {
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        take: 5,
        include: {
          channel: { select: { id: true, name: true } },
        },
      },
    },
  });

  if (!user) {
    console.log("❌ 未找到测试用户");
    return;
  }

  console.log(`用户: ${user.email}`);
  console.log(`订阅数: ${user.subscriptions.length}`);
  console.log("");

  if (user.subscriptions.length === 0) {
    console.log("⚠️ 该用户没有订阅任何频道");
    return;
  }

  // 3. 测试每个频道的今日消息数
  console.log("各频道今日消息数（从北京时间00:00开始）:");
  for (const sub of user.subscriptions) {
    const count = await prisma.message.count({
      where: {
        channelId: sub.channel.id,
        createdAt: { gte: since },
        channel: { isActive: true },
      },
    });
    console.log(`  - ${sub.channel.name}: ${count} 条`);
  }
  console.log("");

  // 4. 测试总消息数
  const totalCount = await prisma.message.count({
    where: {
      channelId: { in: user.subscriptions.map((s) => s.channel.id) },
      createdAt: { gte: since },
      channel: { isActive: true },
    },
  });
  console.log(`今日总消息数: ${totalCount} 条`);
  console.log("");

  // 5. 判断是否有足够数据
  if (totalCount === 0) {
    console.log("❌ 今日没有任何消息，KOL对比将显示'讨论较少'");
  } else {
    console.log("✅ 有足够数据生成KOL对比");
  }

  await prisma.$disconnect();
}

testKolCompare().catch((err) => {
  console.error("测试失败:", err);
  process.exit(1);
});
