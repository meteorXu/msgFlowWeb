import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { canAccessChannel } from "@/lib/channel-access";
import { subscribeChannel } from "@/lib/redis-pubsub";

// SSE 长连接:必须 Node 运行时 + 不缓存。
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// 心跳间隔:定期发注释行,防 nginx/中间层把空闲长连接掐掉,也便于探测断连。
const HEARTBEAT_MS = 25_000;

/**
 * GET /api/channels/stream/[channelId] — 直播间 feed 的服务端推送(SSE)。
 *
 * 鉴权走 NextAuth cookie(EventSource 同源自动带 cookie),权限复用 canAccessChannel。
 * 订阅该频道的 Redis 事件,有新消息时推一个 `new-message` 事件;客户端收到后自行重取
 * feed(只推信号不推内容,权限/分页全复用 feed 接口,杜绝向无权限连接泄漏内容)。
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ channelId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { channelId } = await params;
  const allowed = await canAccessChannel(session.user.id, channelId, session.user.isVip);
  if (!allowed) {
    return new Response("Forbidden", { status: 403 });
  }

  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let unsubscribe: (() => void) | undefined;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          // controller 已关闭,忽略。
        }
      };

      // 先发一条注释,促使中间层立即建立流(避免等到首个事件才 flush)。
      send(": connected\n\n");

      unsubscribe = subscribeChannel(channelId, (payload) => {
        send(`event: new-message\ndata: ${payload}\n\n`);
      });

      heartbeat = setInterval(() => send(": ping\n\n"), HEARTBEAT_MS);

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (heartbeat) clearInterval(heartbeat);
        unsubscribe?.();
        try {
          controller.close();
        } catch {
          // 已关闭,忽略。
        }
      };
      // 客户端断开 / 切频道 → AbortSignal 触发,务必注销订阅,避免监听者泄漏。
      req.signal.addEventListener("abort", cleanup);
    },
    cancel() {
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      unsubscribe?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // nginx 收到此响应头会对该响应关闭缓冲(与站点 location 配置双保险)。
      "X-Accel-Buffering": "no",
    },
  });
}
