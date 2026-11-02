import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  getChannelDigest,
  isKolDigestChannel,
  isSubscribedToChannel,
  parseDigestWindowScope,
} from "@/lib/personal-digest";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ channelId: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  const { channelId } = await params;
  const allowed = await isSubscribedToChannel(session.user.id, channelId);
  if (!allowed) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  // 分类口径校验：智库 / 7×24 频道不出现在 KOL 摘要里。
  const isKolChannel = await isKolDigestChannel(channelId);
  if (!isKolChannel) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const scope = parseDigestWindowScope(req.nextUrl.searchParams.get("scope"));
  const digest = await getChannelDigest(channelId, scope);
  return NextResponse.json(digest, { headers: { "Cache-Control": "private, no-store" } });
}
