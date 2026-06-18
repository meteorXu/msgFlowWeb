import Redis from "ioredis";

/**
 * 频道实时事件的 Redis pub/sub。
 *
 * 用于直播间 feed 的服务端推送(SSE):/api/ingest 入库后 publishChannelEvent 发一个
 * 轻信号,各 app 实例的 SSE 路由通过 subscribeChannel 收到后转发给浏览器 EventSource。
 *
 * 设计要点:
 * - 订阅态连接不能复用缓存那条(ioredis 进入订阅模式后不能再跑普通命令),所以这里
 *   独立维护「发布连接」+「一条共享订阅连接」。
 * - 共享订阅连接只 psubscribe 一次("rt:channel:*"),用进程内 Map 把消息扇出给各监听者,
 *   不是每个 SSE 连接开一条 Redis 连接(100 连接也只占 1 条订阅连接)。
 * - 因为走 Redis(而非纯进程内 EventEmitter),天然支持将来多 app 实例:每个实例的订阅
 *   连接都会收到 publish,再各自扇出给本地连接。
 * - REDIS_URL 缺失时降级为 no-op;所有错误吞掉,绝不影响入库/请求主流程。
 */

const CHANNEL_PREFIX = "rt:channel:";

type ChannelEventHandler = (payload: string) => void;

const globalForPubSub = globalThis as unknown as {
  msgflowPublisher?: Redis | null;
  msgflowSubscriber?: Redis | null;
  msgflowChannelHandlers?: Map<string, Set<ChannelEventHandler>>;
};

function getHandlers(): Map<string, Set<ChannelEventHandler>> {
  if (!globalForPubSub.msgflowChannelHandlers) {
    globalForPubSub.msgflowChannelHandlers = new Map();
  }
  return globalForPubSub.msgflowChannelHandlers;
}

function getPublisher(): Redis | null {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  if (globalForPubSub.msgflowPublisher !== undefined) return globalForPubSub.msgflowPublisher;

  const client = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 800,
    commandTimeout: 800,
  });
  client.on("error", () => {
    // Pub/sub failures must not take down request handling.
  });
  globalForPubSub.msgflowPublisher = client;
  return client;
}

function ensureSubscriber(): Redis | null {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  if (globalForPubSub.msgflowSubscriber !== undefined) return globalForPubSub.msgflowSubscriber;

  // 订阅连接是长连接:不设 commandTimeout,maxRetriesPerRequest=null 让它一直重连。
  const sub = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: null,
  });
  sub.on("error", () => {
    // Swallow; ioredis auto-reconnects and re-subscribes.
  });
  sub.on("pmessage", (_pattern: string, channel: string, message: string) => {
    if (!channel.startsWith(CHANNEL_PREFIX)) return;
    const channelId = channel.slice(CHANNEL_PREFIX.length);
    const handlers = getHandlers().get(channelId);
    if (!handlers) return;
    for (const handler of handlers) {
      try {
        handler(message);
      } catch {
        // One bad listener must not break the others.
      }
    }
  });
  // psubscribe 一次即可;ioredis 在重连后会自动恢复订阅。
  sub.psubscribe(`${CHANNEL_PREFIX}*`).catch(() => {});
  globalForPubSub.msgflowSubscriber = sub;
  return sub;
}

/** 发布"频道有新事件"信号。payload 应为可 JSON 序列化的小对象。best-effort,不抛错。 */
export async function publishChannelEvent(channelId: string, payload: unknown): Promise<void> {
  const publisher = getPublisher();
  if (!publisher || !channelId) return;
  try {
    await publisher.publish(`${CHANNEL_PREFIX}${channelId}`, JSON.stringify(payload));
  } catch {
    // Best-effort: a failed publish just means clients fall back to badge polling.
  }
}

/**
 * 监听某频道的实时事件。handler 收到的是 publish 时的原始 JSON 字符串。
 * 返回注销函数;SSE 连接关闭时务必调用,避免监听者泄漏。
 */
export function subscribeChannel(channelId: string, handler: ChannelEventHandler): () => void {
  ensureSubscriber();
  const handlers = getHandlers();
  let set = handlers.get(channelId);
  if (!set) {
    set = new Set();
    handlers.set(channelId, set);
  }
  set.add(handler);

  return () => {
    const current = handlers.get(channelId);
    if (!current) return;
    current.delete(handler);
    if (current.size === 0) handlers.delete(channelId);
  };
}
