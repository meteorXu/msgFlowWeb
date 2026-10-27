import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireBearerSecret } from "@/lib/bearer-auth";

export const dynamic = "force-dynamic";

const DEFAULT_FETCH_INTERVAL_SECONDS = 300;

export async function GET(req: NextRequest) {
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  try {
    const setting = await prisma.systemSettings.findUnique({
      where: { key: "fetch_interval_seconds" },
      select: { value: true },
    });
    const configured = Number(setting?.value);
    const interval = Number.isSafeInteger(configured) && configured > 0
      ? configured
      : DEFAULT_FETCH_INTERVAL_SECONDS;
    const etag = `"fetch-interval-${interval}"`;
    const headers = {
      ETag: etag,
      "Cache-Control": "private, no-cache",
    };
    const clientEtags = (req.headers.get("if-none-match") || "")
      .split(",")
      .map((value) => value.trim());

    if (clientEtags.includes(etag) || clientEtags.includes("*")) {
      return new Response(null, { status: 304, headers });
    }

    return NextResponse.json(
      { fetch_interval_seconds: interval },
      { headers },
    );
  } catch (error) {
    console.error("Failed to fetch scheduler interval:", error);
    return NextResponse.json({ error: "Failed to fetch setting" }, { status: 500 });
  }
}
