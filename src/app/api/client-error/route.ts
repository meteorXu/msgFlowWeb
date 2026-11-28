import { NextRequest, NextResponse } from "next/server";
import { logError } from "@/lib/server-log";

/**
 * POST /api/client-error
 *
 * 浏览器端未捕获异常的上报口。
 *
 * 之前页面在客户端炸掉时，服务端日志里什么都看不到 —— 只能靠用户口述
 * 「页面不显示数据」，而服务端看到的是请求正常返回 200。
 * 客户端的报错只在浏览器控制台里，排查时等于瞎猜。
 * 这个接口把 window.onerror / unhandledrejection 的内容落进服务端日志，
 * 下一次复现就能直接读到原因。
 *
 * 只收错误本身与路径，不收任何业务数据。
 */

interface ClientErrorPayload {
  message?: unknown;
  stack?: unknown;
  kind?: unknown;
  pathname?: unknown;
  source?: unknown;
}

function str(value: unknown, max = 500): string {
  if (typeof value !== "string") return "";
  return value.slice(0, max);
}

/** 每个 IP 每分钟最多上报 30 条。 */
const hitsByIp = new Map<string, number[]>();

export async function POST(req: NextRequest) {
  // 简单限流：这个口是公开的（要接住未登录时也会炸的页面），
  // 不限流的话日志会被刷爆，真正的错误反而看不见。
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown";
  const now = Date.now();
  const bucket = (hitsByIp.get(ip) ?? []).filter((ts) => now - ts < 60_000);
  if (bucket.length >= 30) {
    return new Response("Too many reports", { status: 429 });
  }
  bucket.push(now);
  hitsByIp.set(ip, bucket);

  let payload: ClientErrorPayload = {};
  try {
    payload = (await req.json()) as ClientErrorPayload;
  } catch {
    payload = {};
  }

  const message = str(payload.message);
  const stack = str(payload.stack, 2000);
  const pathname = str(payload.pathname, 300);
  const kind = str(payload.kind, 40);
  const source = str(payload.source, 300);

  if (!message && !stack) {
    return new Response("Nothing to report", { status: 400 });
  }

  logError(
    "client",
    "client_error",
    new Error(message || "client-side error"),
    { kind: kind || "error", pathname, source, stack },
  );

  return NextResponse.json({ ok: true });
}
