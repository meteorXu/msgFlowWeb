import { NextRequest, NextResponse } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import {
  getRuntimeSecretStatus,
  saveRuntimeSecrets,
} from "@/lib/runtime-secrets";

/**
 * GET /api/admin/settings/runtime-secrets
 *   → 当前 key / 端点的状态（只回掩码，不回明文）
 *
 * PUT /api/admin/settings/runtime-secrets
 *   → { apiKey?, endpoint? }；传空串或 null 表示「清除覆盖，回落到环境变量」
 *
 * 为什么单独开一个接口：/api/admin/settings 的 GET 会把 SystemSettings
 * 整张表返回给浏览器，里面可能有别的敏感值；密钥只该走这个专用接口，
 * 而且回显必须是掩码。
 */
export async function GET() {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    return NextResponse.json(await getRuntimeSecretStatus());
  } catch (error) {
    console.error("Failed to read runtime secrets:", error);
    return new Response("Failed to read", { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const body = await req.json();
    const apiKey = typeof body?.apiKey === "string" ? body.apiKey : undefined;
    const endpoint = typeof body?.endpoint === "string" ? body.endpoint : undefined;

    if (apiKey === undefined && endpoint === undefined) {
      return new Response("Nothing to update", { status: 400 });
    }

    await saveRuntimeSecrets({ apiKey, endpoint });
    return NextResponse.json(await getRuntimeSecretStatus());
  } catch (error) {
    console.error("Failed to update runtime secrets:", error);
    return new Response("Failed to update", { status: 500 });
  }
}
