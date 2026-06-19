import { NextResponse } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import { recomputeAndPersistWordClouds } from "@/lib/wordcloud";

export async function POST() {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { clouds, updatedAt } = await recomputeAndPersistWordClouds();
    return NextResponse.json({
      success: true,
      words: clouds.market ?? [],
      clouds,
      updatedAt,
    });
  } catch (error) {
    console.error("WordCloud recompute error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
