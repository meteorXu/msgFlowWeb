/**
 * 调试 brief 生成问题
 * 运行: npx tsx src/scripts/debug-brief.ts
 */

import { gatherBriefData } from "@/lib/brief-data";
import { generatePremarketChannelSummaries } from "@/lib/brief-channel-premarket";

async function main() {
  console.log("=== 开始调试 brief 生成 ===\n");

  // 1. 收集数据
  console.log("1. 收集数据...");
  const data = await gatherBriefData();

  console.log("时间窗口:", data.window.startLabel, "~", data.window.endLabel);
  console.log("频道数量:", data.source.channelCount);
  console.log("频道列表:", data.source.channelNames);
  console.log("排除频道:", data.source.excludedChannelNames);
  console.log("普通消息数:", data.messages.length);
  console.log("大V消息数:", data.bigVMessages.length);

  if (data.bigVMessages.length > 0) {
    console.log("\n大V消息按频道分组:");
    const grouped = new Map<string, number>();
    for (const msg of data.bigVMessages) {
      grouped.set(msg.channelName, (grouped.get(msg.channelName) || 0) + 1);
    }
    for (const [name, count] of grouped.entries()) {
      console.log(`  - ${name}: ${count} 条消息`);
    }
  } else {
    console.log("\n⚠️ 没有找到大V合集频道的消息");
  }

  // 2. 尝试生成盘前摘要
  console.log("\n2. 生成盘前频道摘要...");
  const result = await generatePremarketChannelSummaries(data);

  console.log("生成结果:");
  console.log("  - 摘要数量:", result.summaries.length);
  console.log("  - 模型:", result.model);
  console.log("  - 输入 tokens:", result.inputTokens);
  console.log("  - 输出 tokens:", result.outputTokens);
  console.log("  - 成本:", result.cost);

  if (result.summaries.length > 0) {
    console.log("\n生成的摘要:");
    for (const summary of result.summaries) {
      console.log(`\n频道: ${summary.channelName}`);
      console.log(`消息数: ${summary.messageCount}`);
      console.log(`摘要: ${summary.summary.substring(0, 200)}...`);
    }
  } else {
    console.log("\n⚠️ 没有生成任何频道摘要");
  }

  console.log("\n=== 调试完成 ===");
}

main().catch(console.error);
