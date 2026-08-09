import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  normalizeChannelSearchLimit,
  normalizeChannelSearchQuery,
  searchChannelMessages,
} from "@/lib/channel-search-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const query = normalizeChannelSearchQuery(req.nextUrl.searchParams.get("q"));
    if (query.length < 2) {
      return NextResponse.json(
        { items: [] },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const items = await searchChannelMessages(
      session.user.id,
      query,
      normalizeChannelSearchLimit(req.nextUrl.searchParams.get("limit")),
      req.nextUrl.searchParams.get("cursor"),
    );

    return NextResponse.json(
      items,
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Channels/search error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
