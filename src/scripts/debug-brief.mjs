/**
 * 调试 brief 生成问题
 * 运行: node --loader ts-node/esm src/scripts/debug-brief.mjs
 * 或者: node --import tsx src/scripts/debug-brief.mjs
 */

import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log("=== 调试 brief 生成问题 ===\n");

  // 1. 检查今天的 brief 缓存
  const today = new Date();
  const bj = new Date(today.getTime() + 8 * 3600000);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(bj.getUTCDate()).padStart(2, '0');
  const key = `brief_${y}${m}${dd}`;

  console.log('1. 检查今天的 brief 缓存:', key);

  const briefCache = await prisma.systemSettings.findUnique({ where: { key } });
  if (briefCache) {
    console.log('✅ Brief 已生成');
    const brief = JSON.parse(briefCache.value);
    console.log('  - 生成时间:', brief.generatedAt);
    console.log('  - 模式:', brief.mode);
    console.log('  - 模型:', brief.model);
    console.log('  - 内容长度:', brief.content.length, '字符');
    console.log('  - 内容预览:', brief.content.substring(0, 200));
  } else {
    console.log('❌ Brief 未生成');
  }

  // 2. 检查大V合集频道
  console.log('\n2. 检查大V合集频道:');
  const bigVChannels = await prisma.channel.findMany({
    where: {
      OR: [
        { name: { contains: '大V合集' } },
        { name: { contains: '大v合集' } },
        { name: { contains: '大Ｖ合集' } },
      ]
    },
    select: {
      id: true,
      name: true,
      isActive: true,
      isListed: true,
      _count: { select: { messages: true } }
    }
  });

  if (bigVChannels.length === 0) {
    console.log('❌ 没有找到大V合集频道');
  } else {
    for (const channel of bigVChannels) {
      console.log(`\n频道: ${channel.name}`);
      console.log('  - ID:', channel.id);
      console.log('  - isActive:', channel.isActive);
      console.log('  - isListed:', channel.isListed);
      console.log('  - 消息总数:', channel._count.messages);

      // 检查时间窗口内的消息
      const now = new Date();
      const bjNow = new Date(now.getTime() + 8 * 3600000);
      const endIso = bjNow.toISOString();

      const startDate = new Date(bjNow);
      startDate.setUTCDate(startDate.getUTCDate() - 1);
      startDate.setUTCHours(10, 0, 0, 0); // 18:00 Beijing = 10:00 UTC
      const startIso = startDate.toISOString();

      const recentCount = await prisma.message.count({
        where: {
          channelId: channel.id,
          createdAt: {
            gte: new Date(startIso),
            lt: new Date(endIso)
          }
        }
      });

      console.log(`  - 时间窗口 (${startIso.slice(0,16)} ~ ${endIso.slice(0,16)}) 内消息数:`, recentCount);
    }
  }

  // 3. 检查所有活跃频道
  console.log('\n3. 所有活跃频道:');
  const activeChannels = await prisma.channel.findMany({
    where: { isActive: true, isListed: true },
    select: { id: true, name: true },
    orderBy: { name: 'asc' }
  });
  console.log('活跃频道数:', activeChannels.length);
  console.log('频道列表:');
  for (const channel of activeChannels) {
    console.log(`  - ${channel.name}`);
  }

  await prisma.$disconnect();
  console.log('\n=== 调试完成 ===');
}

main().catch((error) => {
  console.error('Error:', error);
  process.exit(1);
});
