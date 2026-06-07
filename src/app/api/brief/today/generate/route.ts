import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { briefKeyForDate, generateTodayBrief } from "@/lib/brief";
import { logError, logInfo, requestId } from "@/lib/server-log";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST() {
  const reqId = requestId("brief_generate");
  const session = await auth();
  if (!session?.user) {
    logInfo("brief_generate_api", "denied", { reqId, reason: "unauthenticated" });
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const now = new Date();
  const key = briefKeyForDate(now);
  logInfo("brief_generate_api", "started", { reqId, key, userId: session.user.id });

  const generated = await generateTodayBrief({ now, endAt: now });
  if (!generated.ok || !generated.brief) {
    logInfo("brief_generate_api", "failed", { reqId, key, error: generated.error });
    return NextResponse.json({ error: generated.error || "generate_failed" }, { status: 502 });
  }

  const brief = generated.brief;
  try {
    await prisma.systemSettings.upsert({
      where: { key },
      update: { value: JSON.stringify(brief) },
      create: {
        key,
        value: JSON.stringify(brief),
        description: `manual brief ${brief.window.endLabel}`,
      },
    });
  } catch (error) {
    logError("brief_generate_api", "persist_failed", error, { reqId, key, userId: session.user.id });
    return NextResponse.json({ error: "persist_failed" }, { status: 500 });
  }

  logInfo("brief_generate_api", "completed", {
    reqId,
    key,
    userId: session.user.id,
    model: brief.model,
    latencyMs: brief.latencyMs,
  });

  return NextResponse.json({
    success: true,
    key,
    window: brief.window,
  });
}
