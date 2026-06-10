import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { cachedJson } from "@/lib/cache";
import { listResearchChannels } from "@/lib/research-channels";

export const dynamic = "force-dynamic"; // 鉴权后实时返回;VIP 状态变化要立即生效

// GET /api/channels/research - 智库频道列表( VIP 限定)。
//
// 鉴权:
//   - 未登录 → 401
//   - 登录但非 VIP → 403
//   - VIP → 200
//
// 鉴权靠 next-auth session(JWT 里 60s TTL 缓存 isVip),与页面侧 /research 同源。
export async function GET() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  if (!session.user.isVip) {
    return NextResponse.json({ error: "vip_required" }, { status: 403 });
  }

  try {
    const channels = await cachedJson("api:channels:research:v1", 45, listResearchChannels);
    return NextResponse.json(channels, {
      headers: {
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Failed to fetch research channels:", error);
    return NextResponse.json(
      { error: "Failed to fetch research channels" },
      { status: 500 }
    );
  }
}
