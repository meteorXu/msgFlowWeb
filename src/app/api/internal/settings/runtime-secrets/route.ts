import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { getRuntimeSecrets } from "@/lib/runtime-secrets";

/**
 * GET /api/internal/settings/runtime-secrets
 *
 * 采集端（msgflowtrading）拉取和 Web 同一份运行时密钥。
 *
 * 为什么要这个接口：MiniMax 的 key 之前两边各写一份（Web 的 env 文件 +
 * 采集端的 systemd unit），换 key 要改两个地方，还常常只改一边。
 * 统一放 SystemSettings 之后，采集端从这儿取，两边永远一致；
 * 采集端拿到的是**明文**（它要真的去调 API），所以接口必须鉴权 ——
 * 用的是和 /api/ingest 同一把凭据（INGEST_SECRET / MSGFLOWTRADING_SYNC_TOKEN）。
 */
export async function GET(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, [
    "MSGFLOWTRADING_SYNC_TOKEN",
    "INGEST_SECRET",
  ]);
  if (authError) return authError;

  try {
    const secrets = await getRuntimeSecrets();
    return NextResponse.json({
      minimax_api_key: secrets.apiKey,
      minimax_ocr_endpoint: secrets.endpoint,
    });
  } catch (error) {
    console.error("Failed to read runtime secrets:", error);
    return new Response("Failed to read", { status: 500 });
  }
}
