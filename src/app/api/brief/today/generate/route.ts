import { NextResponse } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import { briefKeyForDate, getOrGenerateTodayBrief } from "@/lib/brief";
import { deleteCache } from "@/lib/cache";
import { logInfo, requestId } from "@/lib/server-log";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // 增加到 5 分钟

export async function POST() {
  const reqId = requestId("brief_generate");
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = new Date();
  const key = briefKeyForDate(now);
  const startedAt = now.toISOString();
  logInfo("brief_generate_api", "manual_generation_started", { reqId, adminId, key });

  const result = await getOrGenerateTodayBrief({
    force: true,
    trigger: "admin_manual",
    now,
    endAt: now,
  });

  await deleteCache([`api:dashboard:brief:v1:${key}`]);

  logInfo("brief_generate_api", "manual_generation_finished", {
    reqId,
    adminId,
    key,
    ok: result.ok,
    regenerated: result.regenerated,
    messageCount: result.brief?.messageCount ?? 0,
    sourceCount: result.brief?.sourceCount ?? 0,
    model: result.brief?.model ?? null,
  });

  return NextResponse.json(
    {
      ok: result.ok,
      key,
      startedAt,
      finishedAt: new Date().toISOString(),
      regenerated: result.regenerated,
      model: result.brief?.model ?? null,
      mode: result.brief?.mode ?? null,
      window: result.brief?.window ?? null,
      sourceCount: result.brief?.sourceCount ?? 0,
      messageCount: result.brief?.messageCount ?? 0,
      chunkCount: result.brief?.chunkCount ?? 0,
      inputTokens: result.brief?.inputTokens ?? 0,
      outputTokens: result.brief?.outputTokens ?? 0,
      cost: result.brief?.cost ?? 0,
      error: result.error ?? null,
    },
    { status: result.ok ? 200 : 500, headers: { "Cache-Control": "private, no-store" } },
  );
}
