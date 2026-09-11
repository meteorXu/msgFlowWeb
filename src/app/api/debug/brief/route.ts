import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { gatherBriefData } from "@/lib/brief-data";
import { generatePremarketChannelSummaries } from "@/lib/brief-channel-premarket";
import { readBriefFromCache, briefKeyForDate } from "@/lib/brief";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, ["ADMIN_INTERNAL_SECRET", "CRON_SECRET"]);
  if (authError) return authError;

  try {
    const key = briefKeyForDate();
    const cachedBrief = await readBriefFromCache(key);

    // 收集数据
    const data = await gatherBriefData();

    // 尝试生成盘前摘要
    const premarketSummaries = await generatePremarketChannelSummaries(data);

    // 统计大V消息按频道分组
    const bigVGrouped = new Map<string, number>();
    for (const msg of data.bigVMessages) {
      bigVGrouped.set(msg.channelName, (bigVGrouped.get(msg.channelName) || 0) + 1);
    }

    return NextResponse.json({
      briefKey: key,
      cached: cachedBrief ? {
        generatedAt: cachedBrief.generatedAt,
        mode: cachedBrief.mode,
        model: cachedBrief.model,
        contentLength: cachedBrief.content.length,
        contentPreview: cachedBrief.content.substring(0, 200),
      } : null,
      dataCollection: {
        window: {
          start: data.window.startLabel,
          end: data.window.endLabel,
        },
        source: {
          channelCount: data.source.channelCount,
          channelNames: data.source.channelNames,
          excludedChannelNames: data.source.excludedChannelNames,
          messageCount: data.source.messageCount,
        },
        messages: {
          normal: data.messages.length,
          bigV: data.bigVMessages.length,
        },
        bigVByChannel: Object.fromEntries(bigVGrouped),
      },
      premarketSummaries: {
        count: premarketSummaries.summaries.length,
        summaries: premarketSummaries.summaries.map(s => ({
          channelName: s.channelName,
          messageCount: s.messageCount,
          summaryLength: s.summary.length,
          summaryPreview: s.summary.substring(0, 100),
        })),
        usage: {
          model: premarketSummaries.model,
          provider: premarketSummaries.provider,
          inputTokens: premarketSummaries.inputTokens,
          outputTokens: premarketSummaries.outputTokens,
          cost: premarketSummaries.cost,
        }
      }
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      },
      { status: 500 }
    );
  }
}
