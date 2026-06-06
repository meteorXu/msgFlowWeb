import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { briefKeyForDate, generateTodayBrief } from "@/lib/brief";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MANUAL_BRIEF_COST = 10;

export async function POST() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { points: true },
  });
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (user.points < MANUAL_BRIEF_COST) {
    return NextResponse.json({ error: "积分不足，生成盘前早知道需要 10 积分" }, { status: 400 });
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
    await prisma.$transaction(async (tx) => {
      const debit = await tx.user.updateMany({
        where: {
          id: session.user.id,
          points: { gte: MANUAL_BRIEF_COST },
        },
        data: { points: { decrement: MANUAL_BRIEF_COST } },
      });

      if (debit.count === 0) {
        throw new Error("INSUFFICIENT_POINTS");
      }

      await tx.systemSettings.upsert({
        where: { key },
        update: { value: JSON.stringify(brief) },
        create: {
          key,
          value: JSON.stringify(brief),
          description: `手动生成盘前早知道 ${brief.window.endLabel}`,
        },
      });

      await tx.pointsHistory.create({
        data: {
          userId: session.user.id,
          amount: -MANUAL_BRIEF_COST,
          type: "brief_manual_generate",
          remark: `手动生成盘前早知道 ${brief.window.startLabel} ~ ${brief.window.endLabel}`,
        },
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message === "INSUFFICIENT_POINTS") {
      return NextResponse.json({ error: "积分不足，生成盘前早知道需要 10 积分" }, { status: 400 });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      console.error("Failed to persist manual brief:", error.message);
    } else {
      console.error("Failed to persist manual brief:", error);
    }
    return NextResponse.json({ error: "生成已完成，但写入失败，请稍后重试" }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    cost: MANUAL_BRIEF_COST,
    key,
    window: brief.window,
  });
}
