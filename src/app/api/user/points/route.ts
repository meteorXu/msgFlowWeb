import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { points: true },
    });

    return NextResponse.json(user || { points: 0 });
  } catch (error) {
    console.error("Failed to fetch points:", error);
    return NextResponse.json({ error: "Failed to fetch points" }, { status: 500 });
  }
}