import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { briefKeyForDate, generateTodayBrief } from "@/lib/brief";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = new Date();
  const key = briefKeyForDate(now);
  const generated = await generateTodayBrief({ now, endAt: now });
  if (!generated.ok || !generated.brief) {
    return NextResponse.json(
      { error: generated.error || "生成失败，请稍后重试" },
      { status: 502 },
    );
  }
  const brief = generated.brief;

  try {
    await prisma.systemSettings.upsert({
      where: { key },
      update: { value: JSON.stringify(brief) },
      create: {
        key,
        value: JSON.stringify(brief),
        description: `手动生成盘前早知道 ${brief.window.endLabel}`,
      },
    });
  } catch (error) {
    console.error("Failed to persist manual brief:", error);
    return NextResponse.json({ error: "生成已完成，但写入失败，请稍后重试" }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    key,
    window: brief.window,
  });
}
