import { NextResponse } from "next/server";
import { loadPublicChannels } from "@/lib/channel-list-service";

export const revalidate = 30; // public channel list — serve from ISR for 30s

// GET /api/channels - Public list of active non-research channels with latest message.
// Single round-trip with correlated subqueries.
export async function GET() {
  try {
    const result = await loadPublicChannels();

    return NextResponse.json(result, {
      headers: {
        "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120",
      },
    });
  } catch (error) {
    console.error("Failed to fetch channels:", error);
    return NextResponse.json(
      { error: "Failed to fetch channels" },
      { status: 500 }
    );
  }
}
