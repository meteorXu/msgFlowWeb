import { NextRequest, NextResponse } from "next/server";
import { loadPaperScoreboard } from "@/lib/paper-scoreboard";

export const dynamic = "force-dynamic";

// GET /api/paper/scoreboard[?channelId=...]
// Public read path for the paper-trading record. Scores are written by the
// authenticated replay job, never computed on page load.
export async function GET(req: NextRequest) {
  const channelId = req.nextUrl.searchParams.get("channelId")?.trim() || undefined;
  try {
    const rows = await loadPaperScoreboard(channelId);
    return NextResponse.json(rows, {
      headers: {
        "Cache-Control": "public, s-maxage=60, stale-while-revalidate=240",
      },
    });
  } catch (error) {
    console.error("Failed to load paper scoreboard:", error);
    return NextResponse.json({ error: "Failed to load paper scoreboard" }, { status: 500 });
  }
}
