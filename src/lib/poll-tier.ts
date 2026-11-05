/**
 * 拉取档位（poll tier）—— 决定一个频道多久被 worker 拉取一次。
 *
 * 为什么要独立于 category / investmentStyle：
 *   category("research" | "news" | null) 是「内容类型」，
 *   investmentStyle("中长线价值" | "短线游资" | ...) 是 AI 提炼的「投资风格」自由文本，
 *   两者都在回答「这是什么频道」，而不是「这个频道有多急」。
 *   用自由文本去推断轮询频率很脆（"中长线价值" / "中长线持仓" / "中长线"），
 *   所以这里给出一个显式的操作字段：档位。
 *
 * 背景（为什么现在需要它）：
 *   采集侧此前只有一个全局间隔 fetch_interval_seconds，所有频道共用一个定时器、
 *   一个 4 路并行池、一轮跑完全部 task 的批处理。频道数从 1 涨到 99 的过程中，
 *   一轮的墙钟时间随之线性增长，而最急的频道（7×24 快讯）只能等整轮跑完。
 *   分档之后，高频档独立跑自己的定时器，慢速档（研报/中长线）可以放到 60s+
 *   而不影响快讯的时效。
 *
 * 取值:
 *   "fast"   → 高频/重要频道（7×24 快讯等），默认 15 秒
 *   "normal" → 绝大多数频道，默认沿用 fetch_interval_seconds
 *   "slow"   → 研报/中长线等低时效频道，默认 60 秒
 */

export const POLL_TIER_FAST = "fast";
export const POLL_TIER_NORMAL = "normal";
export const POLL_TIER_SLOW = "slow";

export const POLL_TIERS = [POLL_TIER_FAST, POLL_TIER_NORMAL, POLL_TIER_SLOW] as const;

export type PollTier = (typeof POLL_TIERS)[number];

export const DEFAULT_POLL_TIER: PollTier = POLL_TIER_NORMAL;

/** 各档位在 /admin/settings 里对应的 SystemSettings key。 */
export const POLL_TIER_INTERVAL_KEYS: Record<PollTier, string> = {
  fast: "fetch_interval_seconds_fast",
  normal: "fetch_interval_seconds_normal",
  slow: "fetch_interval_seconds_slow",
};

/** 兼容旧的单一全局间隔：normal 档没有单独配置时回落到它。 */
export const LEGACY_INTERVAL_KEY = "fetch_interval_seconds";

export const POLL_TIER_LABELS: Record<PollTier, string> = {
  fast: "高频",
  normal: "常规",
  slow: "低频",
};

export const POLL_TIER_DESCRIPTIONS: Record<PollTier, string> = {
  fast: "7×24 快讯等需要即时性的频道，走独立高频通道",
  normal: "默认档，绝大多数频道",
  slow: "研报 / 中长线等不依赖时效的频道",
};

/**
 * 把任意输入规整成一个合法档位。未知值一律落到 normal —— 档位写错时
 * 不应该让频道停止采集，最多是时效差一点。
 */
export function normalizePollTier(value: unknown): PollTier {
  if (typeof value !== "string") return DEFAULT_POLL_TIER;
  const trimmed = value.trim().toLowerCase();
  return (POLL_TIERS as readonly string[]).includes(trimmed)
    ? (trimmed as PollTier)
    : DEFAULT_POLL_TIER;
}

/** 各档位间隔的默认值（秒）。 */
export const DEFAULT_POLL_TIER_INTERVALS: Record<PollTier, number> = {
  fast: 15,
  normal: 60,
  slow: 60,
};

/**
 * 间隔下限（秒）。
 *
 * 这里没有"技术上必须 10 秒"的理由 —— 早先的 10 秒只是页面校验随手写的。
 * 真正的约束有两个，都不是这个下限：
 *   1. 一轮的墙钟时间。批处理是阻塞的，一轮要 34 秒时把间隔设成 3 秒，
 *      实际仍然是 34 秒一轮 —— 只是变成连轴转，白烧 CPU。
 *   2. Lark 的 QPS 与进程创建开销。每轮每个频道要 spawn 一次 Python worker
 *      加一次 Node 版 lark-cli，高频档只有几个频道时 3 秒完全撑得住
 *      （约 2 QPS），但把上百个频道的档位也设成 3 秒就会把 CPU 烧在进程创建上。
 *
 * 所以下限放到 3 秒，真正的保护由「每档实测一轮耗时」提供 ——
 * 页面会显示这一档实际要多久，间隔低于它就没有意义。
 */
export const MIN_INTERVAL_SECONDS = 3;

/**
 * 飞书开放平台对「获取会话历史消息」`GET /open-apis/im/v1/messages` 的频控
 * （等级 4，自建应用 / 商店应用一致）：
 *
 *     50 次/秒  且  1000 次/分钟
 *
 * 两个上限是「或」的关系 —— 任一被触达即触发限流：
 * HTTP 429 + 错误码 99991400，响应头带建议等待时间。
 *
 * 关键：lark-cli 的 raw `api` 子命令**不做任何限速**（官方称其为
 * "Raw HTTP escape hatch"），超限只能由采集侧自己避免。
 */
export const LARK_RATE_LIMIT_PER_SECOND = 50;
export const LARK_RATE_LIMIT_PER_MINUTE = 1000;

/** 安全余量：按 80% 算，留出翻页和突发。 */
export const SAFE_CALLS_PER_MINUTE = Math.floor(LARK_RATE_LIMIT_PER_MINUTE * 0.8);

/**
 * 估算一个档位每分钟会打多少次飞书接口。
 *
 * 按「每频道每轮 1 次调用」估算 —— 实际会更高：频道积压时消息列表要翻页，
 * 一次轮询可能打 2~4 次。所以这个数要当下限看。
 */
export function projectCallsPerMinute(
  channelCount: number,
  intervalSeconds: number,
): number {
  if (!Number.isFinite(channelCount) || channelCount <= 0) return 0;
  if (!Number.isFinite(intervalSeconds) || intervalSeconds <= 0) return 0;
  return Math.ceil(channelCount * (60 / intervalSeconds));
}

/**
 * 自动分档的阈值（条/天，近 7 天平均）。
 *
 * 为什么按消息量分：拉取频率要跟「这个频道多久出一条」匹配。
 * 一天出 200 条的快讯和一天出 2 条的研报用同一个间隔，前者会积压、
 * 后者在空转 —— 这就是为什么要分档。
 *
 * 为什么 news / research 不看消息量：它们的类别本身就是语义。
 * 研报频道天然低频（一天几条很正常），活跃度低不代表可以放慢到
 * 错过公告；快讯频道天然高频，按量分反而更准。
 */
export const AUTO_TIER_THRESHOLDS = {
  /** ≥ 这个条/天 → 高频档 */
  fast: 50,
  /** ≥ 这个条/天 → 常规档；低于它 → 低频档 */
  normal: 5,
} as const;

/** 自动分档的统计窗口（天）。 */
export const AUTO_TIER_WINDOW_DAYS = 7;

export type TierSuggestionInput = {
  category?: string | null;
  /** 近 7 天平均每天多少条 */
  messagesPerDay?: number;
};

/**
 * 给单个频道建议档位。
 *
 * 规则（按优先级）：
 *   1. category = "news"     → fast   （7×24 快讯，要即时）
 *   2. category = "research" → slow   （研报，不依赖时效）
 *   3. 其余按消息量：≥50/天 → fast，≥5/天 → normal，<5/天 → slow
 *
 * 消息量拿不到（全新频道、一条消息都没有）时落到 normal ——
 * 没有数据不等于低频。
 */
export function suggestPollTier(input: TierSuggestionInput): PollTier {
  const category = (input.category ?? "").trim().toLowerCase();

  if (category === "news") return POLL_TIER_FAST;
  if (category === "research") return POLL_TIER_SLOW;

  const perDay = input.messagesPerDay;
  if (!Number.isFinite(perDay) || perDay === undefined || perDay < 0) {
    return POLL_TIER_NORMAL;
  }
  if (perDay >= AUTO_TIER_THRESHOLDS.fast) return POLL_TIER_FAST;
  if (perDay >= AUTO_TIER_THRESHOLDS.normal) return POLL_TIER_NORMAL;
  return POLL_TIER_SLOW;
}

/**
 * 从一份 settings map 里解出各档位间隔。
 *
 * settings 接受两种形状：
 *   - 按档位名:   { fast: 15, normal: 60, slow: 300 }
 *   - 按设置 key: { fetch_interval_seconds_fast: 15, ... }
 *
 * 规则：
 *   - 档位自己的值优先
 *   - 没有则回落到旧的 fetch_interval_seconds（生产库上用户已经设成 15）
 *   - 再没有则用该档位的默认值
 *   - 任何小于 1 的值都当作无效（和 admin 页面的下限校验保持一致）
 */
export function resolvePollTierIntervals(
  settings: Record<string, string | number | undefined>,
): Record<PollTier, number> {
  const legacy = Number(settings[LEGACY_INTERVAL_KEY]);
  const legacyValue =
    Number.isSafeInteger(legacy) && legacy > 0 ? legacy : null;

  const resolved = {} as Record<PollTier, number>;
  for (const tier of POLL_TIERS) {
    const raw = settings[tier] ?? settings[POLL_TIER_INTERVAL_KEYS[tier]];
    const own = Number(raw);
    if (Number.isSafeInteger(own) && own > 0) {
      resolved[tier] = own;
      continue;
    }
    if (legacyValue !== null) {
      resolved[tier] = legacyValue;
      continue;
    }
    resolved[tier] = DEFAULT_POLL_TIER_INTERVALS[tier];
  }
  return resolved;
}
