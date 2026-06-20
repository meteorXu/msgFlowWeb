import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import {
  loadChannelAccess,
  loadContentMessages,
  normalizeContentPageParams,
} from "@/lib/channel-message-service";
import { logError, logInfo, requestId } from "@/lib/server-log";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ channelId: string }> },
) {
  const reqId = requestId("content");
  const session = await auth();
  if (!session?.user) {
    logInfo("content_api", "denied", { reqId, reason: "unauthenticated" });
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { channelId } = await params;
    const access = await loadChannelAccess(session.user.id, channelId, session.user.isVip);
    if (!access?.allowed) {
      logInfo("content_api", "denied", { reqId, reason: "forbidden", channelId });
      return new Response("Forbidden", { status: 403 });
    }

    const pageParams = normalizeContentPageParams(req.nextUrl.searchParams);
    const result = await loadContentMessages(channelId, pageParams);

    logInfo("content_api", "completed", {
      reqId,
      channelId,
      page: result.page,
      pageSize: result.pageSize,
      returned: result.messages.length,
      includeOcr: pageParams.includeOcr,
      targetMessageId: pageParams.targetMessageId,
      messagesWithLinks: result.messages.filter((msg) => (msg.links?.length ?? 0) > 0).length,
      linkCount: result.messages.reduce((sum, msg) => sum + (msg.links?.length ?? 0), 0),
    });

    return Response.json(result);
  } catch (error) {
    logError("content_api", "failed", error, { reqId });
    return new Response("Failed to fetch", { status: 500 });
  }
}
