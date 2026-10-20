import { NextRequest, NextResponse } from "next/server";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { parseIngestRequest } from "@/lib/ingest-payload";
import { getIngestRequestMetrics, ingestChannelMessages } from "@/lib/ingest-service";
import { logError, logInfo, requestId } from "@/lib/server-log";
import { publishChannelEvent } from "@/lib/redis-pubsub";

export async function POST(req: NextRequest) {
  const reqId = requestId("ingest");
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) {
    logInfo("ingest", "auth_failed", { reqId });
    return authError;
  }

  try {
    const parsedPayload = parseIngestRequest(await req.json());

    if (!parsedPayload.ok) {
      logInfo("ingest", "invalid_payload", {
        reqId,
        ...parsedPayload.details,
      });
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }

    const { channelId, messages } = parsedPayload.value;
    const metrics = getIngestRequestMetrics(messages);

    logInfo("ingest", "request_received", {
      reqId,
      channelId,
      ...metrics,
    });

    const ingestResult = await ingestChannelMessages(channelId, messages);
    const {
      newCount,
      skipCount,
      updatedImageCount,
      updatedMessageCount,
      cleanedCount,
      total,
      linkCandidates,
      linksCreated,
      linksExisting,
      createdMessageIds,
      skippedMessageIds,
    } = ingestResult;

    if (cleanedCount > 0) {
      logInfo("ingest", "promo_content_cleaned", {
        reqId,
        channelId,
        cleaned: cleanedCount,
      });
    }
    if (updatedImageCount > 0) {
      logInfo("ingest", "image_ocr_updated", {
        reqId,
        updated: updatedImageCount,
      });
    }
    if (updatedMessageCount > 0) {
      logInfo("ingest", "message_content_ocr_updated", {
        reqId,
        updated: updatedMessageCount,
      });
    }
    if (linkCandidates > 0) {
      logInfo("ingest", "links_processed", {
        reqId,
        candidates: linkCandidates,
        created: linksCreated,
        existing: linksExisting,
      });
    }

    // 有新消息或内容更新 → 推送实时信号给正在看该频道的 SSE 连接(best-effort,不影响返回)。
    // 注意:全能的野人等图片群的正文是 OCR 补写,走的是 UPDATE(newCount=0,
    // updatedImageCount/updatedMessageCount>0),所以更新也要推,否则补上的文字不会实时显示。
    if (newCount > 0 || updatedMessageCount > 0 || updatedImageCount > 0) {
      try {
        await publishChannelEvent(channelId, {
          type: "new",
          count: newCount,
          updated: updatedMessageCount + updatedImageCount,
        });
      } catch {
        // 推送失败时客户端仍有 badge 轮询兜底。
      }
    }

    logInfo("ingest", "request_completed", {
      reqId,
      channelId,
      newCount,
      skipCount,
      updatedImageCount,
      updatedMessageCount,
      cleanedCount,
      total,
      createdMessageIds,
      skippedMessageIds,
    });

    return NextResponse.json({
      success: true,
      newCount,
      skipCount,
      updatedImageCount,
      updatedMessageCount,
      total,
      createdMessageIds,
      skippedMessageIds,
    });
  } catch (error) {
    logError("ingest", "request_failed", error, { reqId });
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
