import { prisma } from "@/lib/db";
import { logInfo } from "@/lib/server-log";

/**
 * 记录"某用户调用了某 AI 栏目(走 LLM)"。
 *   - 结构化日志(scope=ai),便于实时排查;
 *   - 持久化到 PageEvent(eventType=ai_call),便于按用户 / 栏目统计。
 * best-effort:统计失败绝不影响功能。
 *
 * 统计示例:
 *   SELECT meta, count(*) FROM "PageEvent" WHERE "eventType"='ai_call' GROUP BY meta;
 *   SELECT "userId", path, count(*) FROM "PageEvent" WHERE "eventType"='ai_call'
 *     AND "createdAt" > now()-interval '1 day' GROUP BY "userId", path;
 */
export async function logAiCall(
  userId: string,
  feature: string,
  extra: Record<string, unknown> = {},
): Promise<void> {
  logInfo("ai", "feature_call", { userId, feature, ...extra });
  try {
    await prisma.pageEvent.create({
      data: {
        userId,
        eventType: "ai_call",
        path: feature,
        meta: JSON.stringify({ feature, ...extra }),
      },
    });
  } catch {
    // 统计写入失败不影响主流程
  }
}
