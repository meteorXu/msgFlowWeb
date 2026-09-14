import { analyzeAllChannelsInvestmentStyle } from "@/lib/channel-investment-style";

/**
 * 批量分析所有频道的投资风格
 * 用法: node scripts/analyze-channel-styles.js
 */
async function main() {
  console.log("Starting channel investment style analysis...");
  await analyzeAllChannelsInvestmentStyle();
  console.log("Done!");
  process.exit(0);
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
