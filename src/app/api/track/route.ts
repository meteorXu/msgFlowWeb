import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  buildTrackingRows,
  TRACK_MAX_BODY_BYTES,
  TRACK_MAX_EVENTS,
} from "@/lib/tracking-service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  const contentLength = Number(req.headers.get("content-length") ?? 0);
  if (contentLength > TRACK_MAX_BODY_BYTES) {
    return NextResponse.json({ error: "payload too large" }, { status: 413 });
  }

  let body: { events?: unknown[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const events = Array.isArray(body.events) ? body.events : [];
  if (events.length === 0) {
    return NextResponse.json({ ok: true, persisted: 0 });
  }
  if (events.length > TRACK_MAX_EVENTS) {
    return NextResponse.json({ error: "too many events" }, { status: 413 });
  }

  const rows = buildTrackingRows(userId, events, req.headers.get("user-agent"));

  if (rows.length === 0) {
    return NextResponse.json({ ok: true, persisted: 0 });
  }

  try {
    await prisma.pageEvent.createMany({ data: rows });
  } catch (err) {
    console.error("track createMany failed:", err);
    return NextResponse.json({ error: "persist failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, persisted: rows.length });
}
