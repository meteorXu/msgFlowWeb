export type TrackingEventType = "page_view" | "action" | "page_blur" | "page_focus";

export interface TrackingRow {
  userId: string;
  eventType: string;
  path: string;
  durationMs: number | null;
  meta: string | null;
}

export interface ParsedUserAgent {
  deviceType: string;
  os: string;
  browser: string;
}

export const TRACK_MAX_EVENTS = 200;
export const TRACK_MAX_BODY_BYTES = 10 * 1024;
export const TRACK_MAX_DURATION_MS = 24 * 60 * 60 * 1000;

const VALID_EVENT_TYPES = new Set<TrackingEventType>([
  "page_view",
  "action",
  "page_blur",
  "page_focus",
]);

export function parseTrackingUserAgent(userAgent: string | null): ParsedUserAgent {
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

export function isTrackingEventType(value: unknown): value is TrackingEventType {
  return typeof value === "string" && VALID_EVENT_TYPES.has(value as TrackingEventType);
}

export function normalizeTrackingDuration(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.min(Math.round(value), TRACK_MAX_DURATION_MS);
}

export function sanitizeTrackingMeta(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};

  const meta: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (typeof key !== "string" || key.length > 32) continue;
    if (typeof raw === "string" && raw.length <= 256) meta[key] = raw;
    else if (typeof raw === "number" || typeof raw === "boolean") meta[key] = raw;
    else if (raw === null) meta[key] = null;
  }
  return meta;
}

export function buildTrackingRows(userId: string, events: unknown[], userAgent: string | null): TrackingRow[] {
  const device = parseTrackingUserAgent(userAgent);
  const rows: TrackingRow[] = [];

  for (const event of events) {
    if (!event || typeof event !== "object") continue;
    const candidate = event as Record<string, unknown>;
    if (!isTrackingEventType(candidate.eventType)) continue;
    if (typeof candidate.path !== "string" || candidate.path.length === 0 || candidate.path.length > 256) continue;

    const duration = normalizeTrackingDuration(candidate.durationMs);
    const metaObj: Record<string, unknown> = {};
    if (duration !== null) metaObj.dur = duration;
    if (typeof candidate.ts === "number" && Number.isFinite(candidate.ts)) metaObj.clientTs = candidate.ts;
    Object.assign(metaObj, sanitizeTrackingMeta(candidate.meta));
    metaObj.deviceType = device.deviceType;
    metaObj.os = device.os;
    metaObj.browser = device.browser;

    rows.push({
      userId,
      eventType: candidate.eventType,
      path: candidate.path,
      durationMs: duration,
      meta: Object.keys(metaObj).length > 0 ? JSON.stringify(metaObj) : null,
    });
  }

  return rows;
}
