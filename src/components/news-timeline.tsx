"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Radio, RefreshCw } from "lucide-react";
import type { NewsFeedResult, NewsItem } from "@/lib/news-feed";
import { beijingHm } from "@/components/report-kit";

/**
 * 时间一律用北京时间、不用 `toLocaleTimeString`。
 *
 * 两条理由：
 *  1. 水合一致 —— 条目现在由服务端渲染，`toLocaleTimeString` 按访问者时区
 *     输出，服务端和浏览器会不一致，React 报 hydration mismatch。
 *  2. 业务正确 —— A 股快讯的「几点几分」应当是北京时间，海外访客看到的
 *     也该是同一个钟点。
 */
import { cn } from "@/lib/utils";

/**
 * 7×24 快讯流。新闻感优先:细时间轴 + 大标题 + 弱化元信息,
 * 配色沿用站内 slate/sky。
 *
 * `initial` 是服务端渲染时给的首页数据 —— 有了它就不必再取一次、也不必显示
 * 加载态。`initial` 为空（服务端查询失败）时退回客户端取数，页面仍可用。
 */
export function NewsTimeline({ initial = null }: { initial?: NewsFeedResult | null }) {
  // 展开状态按条目 id 记录:正文超过一屏高度时折叠,点击展开。
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const isExpanded = (id: string) => expandedIds.has(id);
  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const [items, setItems] = useState<NewsItem[]>(initial?.items ?? []);
  const [loading, setLoading] = useState(initial === null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(initial?.hasMore ?? false);
  const cursorRef = useRef<string | null>(initial?.nextCursor ?? null);
  // effect 里要判断「首屏是否已由服务端给过」—— 用 ref 读，避免把它列进依赖。
  const hadInitial = useRef(initial !== null);

  const load = useCallback(async (before: string | null, append: boolean) => {
    const qs = new URLSearchParams({ limit: "30" });
    if (before) qs.set("before", before);
    const res = await fetch(`/api/news/feed?${qs.toString()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(res.status === 401 ? "请先登录后查看" : "快讯加载失败");
    const data = (await res.json()) as NewsFeedResult;
    cursorRef.current = data.nextCursor;
    setHasMore(data.hasMore);
    setItems((prev) => {
      if (append) {
        // 加载更多:append the older page, deduped by id so a refresh that raced
        // a load-more never double-lists a message.
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...data.items.filter((item) => !seen.has(item.id))];
      }
      // Auto-refresh: merge instead of replacing. Keep every message already on
      // screen (including the pages the user pulled with 加载更多) and prepend
      // only genuinely new items, so the auto-refresh never collapses what the
      // user expanded.
      const seen = new Set(data.items.map((item) => item.id));
      const kept = prev.filter((item) => !seen.has(item.id));
      return [...data.items, ...kept];
    });
    setUpdatedAt(new Date().toISOString());
    return data;
  }, []);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      // 首屏已由服务端渲染 → 不重复取一遍，只记一个「更新于」。
      if (hadInitial.current) {
        setUpdatedAt(new Date().toISOString());
        return;
      }
      try {
        setLoading(true);
        setError(null);
        await load(null, false);
        if (cancelled) return;
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "快讯加载失败");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    // 7×24:每 60 秒静默刷新一次
    const timer = setInterval(() => {
      void load(null, false).catch(() => undefined);
    }, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [load]);

  async function loadMore() {
    if (!cursorRef.current || loadingMore) return;
    setLoadingMore(true);
    try {
      await load(cursorRef.current, true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl">
      {/* 头部 */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-foreground">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-500" />
            </span>
            7×24 快讯
          </h1>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Radio className="h-3 w-3" />
            全天候财经快讯 · 独立于 KOL 观点流
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground/80">
          {updatedAt && <span>更新于 {beijingHm(updatedAt)}</span>}
          <button
            type="button"
            onClick={() => void load(null, false).catch(() => undefined)}
            className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-muted-foreground transition-colors hover:border-sky-300 hover:text-sky-700 dark:hover:border-sky-700 dark:hover:text-sky-300"
          >
            <RefreshCw className="h-3 w-3" />
            刷新
          </button>
        </div>
      </div>

      {loading && (
        <div className="flex items-center justify-center py-16 text-muted-foreground/80">
          <Loader2 className="h-5 w-5 animate-spin" />
          <span className="ml-2 text-sm">加载快讯…</span>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-lg border border-rose-100 bg-rose-50 px-4 py-3 text-sm text-rose-600 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300">
          {error}
        </div>
      )}

      {!loading && !error && items.length === 0 && (
        <div className="rounded-lg border border-border bg-card px-4 py-10 text-center text-sm text-muted-foreground">
          暂无快讯
        </div>
      )}

      {/* 时间轴 */}
      {items.length > 0 && (
        <ol className="relative border-l border-border pl-5">
          {items.map((item, idx) => (
            <li key={item.id} className="relative pb-5 last:pb-0">
              <span
                className={cn(
                  "absolute -left-[26px] top-1.5 h-2 w-2 rounded-full ring-4 ring-background",
                  idx === 0 ? "bg-rose-500" : "bg-muted-foreground/40",
                )}
              />
              <time
                className="font-mono text-[11px] tabular-nums text-muted-foreground/80"
                dateTime={item.createdAt}
              >
                {beijingHm(item.createdAt)}
              </time>
              <div className="mt-1">
                {item.title && (
                  <h2 className="text-[15px] font-semibold leading-6 text-foreground">
                    {item.title}
                  </h2>
                )}
                {item.body && (
                  <div className="mt-1">
                    <p
                      className={cn(
                        "font-serif-cn text-[13px] leading-6 text-foreground/80",
                        !isExpanded(item.id) && "max-h-24 overflow-hidden",
                      )}
                    >
                      {item.body}
                    </p>
                    {(item.bodyTruncated || item.body.length > 140) && (
                      <button
                        type="button"
                        onClick={() => toggleExpanded(item.id)}
                        className="mt-1 text-[11px] font-medium text-sky-600 transition-colors hover:text-sky-700 dark:text-sky-400 dark:hover:text-sky-300"
                      >
                        {isExpanded(item.id) ? "收起" : "展开"}
                      </button>
                    )}
                  </div>
                )}
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground/80">
                  {item.source && (
                    <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-muted-foreground">
                      {item.source}
                    </span>
                  )}
                  <span className="rounded bg-sky-50 px-1.5 py-0.5 text-sky-700 dark:bg-sky-950 dark:text-sky-300">
                    {item.channelName}
                  </span>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}

      {hasMore && (
        <div className="mt-5 flex justify-center">
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={loadingMore}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-4 py-2 text-sm text-foreground/90 transition-colors hover:border-sky-300 hover:text-sky-700 dark:hover:border-sky-700 dark:hover:text-sky-300 disabled:opacity-50"
          >
            {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            加载更多
          </button>
        </div>
      )}
    </div>
  );
}
