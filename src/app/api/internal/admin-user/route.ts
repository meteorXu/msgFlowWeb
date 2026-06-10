import bcrypt from "bcryptjs";
import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { prisma } from "@/lib/db";
import { logError, logInfo, requestId } from "@/lib/server-log";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const reqId = requestId("internal_admin_user");
  const authError = requireAnyBearerSecret(req, ["ADMIN_INTERNAL_SECRET", "CRON_SECRET", "INGEST_SECRET"]);
  if (authError) return authError;

  try {
    const payload = (await req.json()) as { username?: string; password?: string };
    const username = payload.username?.trim();
    const password = payload.password;

    if (!username || !password || password.length < 8) {
      return NextResponse.json(
        { error: "invalid_payload" },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const admin = await prisma.admin.upsert({
      where: { username },
      update: { passwordHash },
      create: { username, passwordHash },
      select: { id: true, username: true },
    });

    logInfo("internal_admin_user", "upserted", { reqId, adminId: admin.id, username: admin.username });

    return NextResponse.json(
      { ok: true, admin },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    logError("internal_admin_user", "upsert_failed", error, { reqId });
    const message = error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500);
    return NextResponse.json(
      { error: "internal_error", message },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
