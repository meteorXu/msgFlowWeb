import type { Metadata } from "next";
import { NewsTimeline } from "@/components/news-timeline";
import { loadNewsFeed } from "@/lib/news-feed";
import { SITE_URL } from "@/lib/site-metadata";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "7×24 A股快讯",
  description:
    "全天候财经快讯流：聚合财联社、每经、证券时报等来源的 A 股实时快讯，独立于 KOL 观点流，按时间轴持续更新。",
  alternates: { canonical: `${SITE_URL}/news` },
};

/**
 * 7×24 快讯（服务端渲染首屏）。
 *
 * 之前整页内容靠客户端再请求一次 `/api/news/feed` 才出现，首屏 HTML 里只有
 * 「加载快讯…」的转圈 —— 于是搜索引擎、分享预览、截图工具看到的都是空页。
 * 这是站内唯一有真实内容的公开页，首屏必须有内容。
 *
 * 保持 `force-dynamic`：快讯每分钟都在变，不能静态缓存。
 */
export default async function NewsPage() {
  // 失败不要 500：公开页不能因为一次查询失败就整页不可用 ——
  // 交给客户端再试（NewsTimeline 在 initial 为空时会自己取一次）。
  let initial = null;
  try {
    initial = await loadNewsFeed({ limit: 30 });
  } catch (error) {
    console.error("news initial load failed:", error);
  }

  return (
    <div className="px-1 py-2 sm:py-4">
      <NewsTimeline initial={initial} />
    </div>
  );
}
