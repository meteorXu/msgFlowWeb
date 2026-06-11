import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

interface IncomingEvent {
  eventType: "page_view" | "action" | "page_blur" | "page_focus";
  path: string;
  durationMs?: number;
  meta?: Record<string, unknown>;
  ts?: number; // client timestamp (ms since epoch) — kept in meta as "clientTs"
}

const VALID_EVENT_TYPES = new Set([
  "page_view",
  "action",
  "page_blur",
  "page_focus",
]);

// Per-user: cap to 200 events / request, 10KB / request
const MAX_EVENTS = 200;
const MAX_BODY_BYTES = 10 * 1024;

function parseUserAgent(userAgent: string | null): { deviceType: string; os: string; browser: string } {
  const ua = userAgent ?? "";
  const lower = ua.toLowerCase();

  const isTablet = /ipad|tablet|playbook|silk/.test(lower) || (/android/.test(lower) && !/mobile/.test(lower));
  const isAndroid = /android/.test(lower);
  const isIos = /iphone|ipad|ipod/.test(lower);
  const isMobile = /mobile|iphone|ipod|android/.test(lower);

  const deviceType = isTablet ? "tablet" : isIos ? "ios" : isAndroid ? "android" : isMobile ? "mobile" : ua ? "pc" : "unknown";

  let os = "unknown";
  if (/windows nt/.test(lower)) os = "windows";
  else if (/mac os x|macintosh/.test(lower) && !isIos) os = "macos";
  else if (isIos) os = "ios";
  else if (isAndroid) os = "android";
  else if (/linux/.test(lower)) os = "linux";

  let browser = "unknown";
  if (/micromessenger/.test(lower)) browser = "wechat";
  else if (/edg\//.test(lower)) browser = "edge";
  else if (/firefox\//.test(lower)) browser = "firefox";
  else if (/chrome\/|crios\//.test(lower) && !/edg\//.test(lower)) browser = "chrome";
  else if (/safari\//.test(lower) && !/chrome\/|crios\//.test(lower)) browser = "safari";

  return { deviceType, os, browser };
}

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  // Body size guard — drop oversized requests silently
  const contentLength = Number(req.headers.get("content-length") ?? 0);
  if (contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "payload too large" }, { status: 413 });
  }

  let body: { events?: IncomingEvent[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const events = Array.isArray(body.events) ? body.events : [];
  if (events.length === 0) {
    return NextResponse.json({ ok: true, persisted: 0 });
  }
  if (events.length > MAX_EVENTS) {
    return NextResponse.json({ error: "too many events" }, { status: 413 });
  }

  const device = parseUserAgent(req.headers.get("user-agent"));

  // Validate + sanitize each event
  const rows: {
    userId: string;
    eventType: string;
    path: string;
    durationMs: number | null;
    meta: string | null;
  }[] = [];

  for (const e of events) {
    if (!e || typeof e !== "object") continue;
    if (!VALID_EVENT_TYPES.has(e.eventType)) continue;
    if (typeof e.path !== "string" || e.path.length === 0 || e.path.length > 256) continue;

    const duration =
      typeof e.durationMs === "number" && Number.isFinite(e.durationMs) && e.durationMs >= 0
        ? Math.min(Math.round(e.durationMs), 24 * 60 * 60 * 1000) // cap 24h
        : null;

    const metaObj: Record<string, unknown> = {};
    if (duration !== null) metaObj.dur = duration;
    if (typeof e.ts === "number" && Number.isFinite(e.ts)) metaObj.clientTs = e.ts;
    if (e.meta && typeof e.meta === "object") {
      for (const [k, v] of Object.entries(e.meta)) {
        if (typeof k !== "string" || k.length > 32) continue;
        // string-coerce values to keep payload small + safe
        if (typeof v === "string" && v.length <= 256) metaObj[k] = v;
        else if (typeof v === "number" || typeof v === "boolean") metaObj[k] = v;
        else if (v === null) metaObj[k] = null;
      }
    }
    // Server-side UA parsing is authoritative. Client meta may be stale or unavailable.
    metaObj.deviceType = device.deviceType;
    metaObj.os = device.os;
    metaObj.browser = device.browser;
    const meta = Object.keys(metaObj).length > 0 ? JSON.stringify(metaObj) : null;

    rows.push({
      userId,
      eventType: e.eventType,
      path: e.path.slice(0, 256),
      durationMs: duration,
      meta,
    });
  }

  if (rows.length === 0) {
    return NextResponse.json({ ok: true, persisted: 0 });
  }

  // Single batched insert — uses the (eventType,createdAt) index for
  // admin aggregation queries. Per-row userId is fine because we only
  // hit this endpoint with a logged-in user.
  try {
    await prisma.pageEvent.createMany({ data: rows });
  } catch (err) {
    console.error("track createMany failed:", err);
    return NextResponse.json({ error: "persist failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, persisted: rows.length });
}
