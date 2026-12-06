export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.msgflow.vip").replace(/\/$/, "");

export const SITE_NAME = "海鲸 Whale";

export const SITE_TITLE = "海鲸 Whale｜A股盘前简报与机构智库";

export const SITE_DESCRIPTION =
  "海鲸 Whale 聚合A股盘前策略、卖方研报、产业链异动、机构调研和短线情绪温度，帮助投资者把碎片化市场信息压缩成可追踪、可复盘的金融研究底稿。";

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
