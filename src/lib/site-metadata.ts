export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.msgflow.vip").replace(/\/$/, "");

export const SITE_NAME = "海鲸 Whale";

export const SITE_TITLE = "海鲸 Whale｜A股信号分类、盘前计划与频道战绩";

export const SITE_DESCRIPTION =
  "海鲸 Whale 聚合A股 KOL 与机构消息，按盘前计划、复盘、买入/卖出、研报、个人经验等类别组织；规则负责召回，上下文与 LLM 复核减少误判，人工可改判，只有最终确认的买卖信号进入可追溯的频道模拟盘战绩。";

export const SITE_KEYWORDS = [
  "A股盘前早知道",
  "盘前策略",
  "机构研报",
  "卖方研报",
  "产业链异动",
  "股票情报",
  "短线情绪",
  "财经智库",
  "投资研究",
  "股票研报查询",
  "KOL信号分类",
  "盘前计划",
  "频道模拟盘战绩",
  "频道评分",
  "个人经验",
];

export const PUBLIC_ROUTES = [
  {
    path: "/",
    priority: 1,
    changeFrequency: "daily" as const,
  },
  {
    path: "/premarket-brief",
    priority: 0.9,
    changeFrequency: "daily" as const,
  },
  {
    path: "/research-intelligence",
    priority: 0.9,
    changeFrequency: "daily" as const,
  },
  {
    path: "/live-market-feed",
    priority: 0.8,
    changeFrequency: "weekly" as const,
  },
  // 站内唯一有真实内容的公开页（其余三个是产品介绍落地页）。
  // 快讯持续更新，收录它才能拿到长尾搜索流量，所以单独给更高频率。
  {
    path: "/news",
    priority: 0.8,
    changeFrequency: "hourly" as const,
  },
];
