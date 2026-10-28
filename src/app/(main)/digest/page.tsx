"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Calendar, Loader2, Star } from "lucide-react";
import { ShareableCardView } from "@/components/shareable-card-view";
import { PersonalDigestCard } from "@/components/personal-digest-card";
import { PERSONAL_DIGEST_WINDOW_HOURS } from "@/lib/personal-digest-constants";
import type {
  PersonalDigest,
  DigestChannelList,
  ChannelDigest,
  DigestChannelRef,
  DigestWindowScope,
} from "@/lib/personal-digest";

interface Row extends DigestChannelRef {
  coreView?: string;
  attitude?: ChannelDigest["attitude"];
  evidence?: ChannelDigest["evidence"];
  sourceMessageCount?: number;
  inputTokens?: number;
  loading: boolean;
}

const CONCURRENCY = 4;
const STARRED_ONLY_STORAGE_KEY = "msgflow:digest:starred-only";
const TODAY_ONLY_STORAGE_KEY = "msgflow:digest:today-only";
const FALLBACK_DISCLAIMER =
  "本简报仅聚合呈现你订阅频道的公开观点，不构成任何投资建议。市场有风险，决策需独立判断。";

async function runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>) {
  let i = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      await worker(items[i++]);
    }
  });
  await Promise.all(runners);
}

function buildScopeQuery(scope: DigestWindowScope) {
  const params = new URLSearchParams();
  if (scope === "today") params.set("scope", "today");
  const query = params.toString();
  return query ? `?${query}` : "";
}

const DIGEST_PREFERENCE_EVENT = "msgflow-digest-preference";

function subscribeToDigestPreferences(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(DIGEST_PREFERENCE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(DIGEST_PREFERENCE_EVENT, onChange);
  };
}

function readDigestPreference(key: string): boolean {
  return window.localStorage.getItem(key) === "1";
}

export default function DigestPage() {
  const [date, setDate] = useState("");
  const [windowLabel, setWindowLabel] = useState(`过去 ${PERSONAL_DIGEST_WINDOW_HOURS} 小时`);
  const [subscribedCount, setSubscribedCount] = useState<number | null>(null);
  const [availableChannelCount, setAvailableChannelCount] = useState(0);
  const [starredAvailableCount, setStarredAvailableCount] = useState(0);
  const [asOf, setAsOf] = useState("");
  const [disclaimer, setDisclaimer] = useState(FALLBACK_DISCLAIMER);
  const [rows, setRows] = useState<Row[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const showStarredOnly = useSyncExternalStore(
    subscribeToDigestPreferences,
    () => readDigestPreference(STARRED_ONLY_STORAGE_KEY),
    () => false,
  );
  const showTodayOnly = useSyncExternalStore(
    subscribeToDigestPreferences,
    () => readDigestPreference(TODAY_ONLY_STORAGE_KEY),
    () => false,
  );

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setListLoading(true);
      setListError(null);
      setRows([]);

      try {
        const scope: DigestWindowScope = showTodayOnly ? "today" : "recent";
        const query = buildScopeQuery(scope);
        const res = await fetch(`/api/digest/channels${query}`);
        if (!res.ok) {
          throw new Error(res.status === 401 ? "请先登录后查看" : "简报生成失败");
        }

        const list = (await res.json()) as DigestChannelList;
        if (cancelled) return;

        const visibleChannels = showStarredOnly ? list.channels.filter((channel) => channel.isStarred) : list.channels;

        setDate(list.date);
        setWindowLabel(list.windowLabel || `过去 ${PERSONAL_DIGEST_WINDOW_HOURS} 小时`);
        setSubscribedCount(list.subscribedCount);
        setAvailableChannelCount(list.channels.length);
        setStarredAvailableCount(list.channels.filter((channel) => channel.isStarred).length);
        setAsOf(list.asOf);
        setDisclaimer(list.disclaimer || FALLBACK_DISCLAIMER);
        setRows(visibleChannels.map((channel) => ({ ...channel, loading: true })));
        setListLoading(false);

        await runPool(visibleChannels, CONCURRENCY, async (channel) => {
          let analysis: Pick<ChannelDigest, "coreView" | "attitude" | "evidence" | "sourceMessageCount" | "inputTokens"> | undefined;
          try {
            const digestRes = await fetch(`/api/digest/channel/${channel.channelId}${query}`);
            if (digestRes.ok) {
              const digest = (await digestRes.json()) as ChannelDigest;
              if (digest.found && digest.coreView) {
                analysis = {
                  coreView: digest.coreView,
                  attitude: digest.attitude,
                  evidence: digest.evidence,
                  sourceMessageCount: digest.sourceMessageCount,
                  inputTokens: digest.inputTokens,
                };
              }
            }
          } catch {
            // Ignore single-channel failures so the rest of the digest can render.
          }

          if (cancelled) return;
          setRows((prev) =>
            prev.map((row) => (row.channelId === channel.channelId ? { ...row, loading: false, ...analysis } : row)),
          );
        });
      } catch (error) {
        if (!cancelled) {
          setListError(error instanceof Error ? error.message : "简报生成失败");
          setListLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [showStarredOnly, showTodayOnly]);

  const handleStarredOnlyChange = (next: boolean) => {
    localStorage.setItem(STARRED_ONLY_STORAGE_KEY, next ? "1" : "0");
    window.dispatchEvent(new Event(DIGEST_PREFERENCE_EVENT));
  };

  const handleTodayOnlyChange = (next: boolean) => {
    localStorage.setItem(TODAY_ONLY_STORAGE_KEY, next ? "1" : "0");
    window.dispatchEvent(new Event(DIGEST_PREFERENCE_EVENT));
  };

  const total = rows.length;
  const done = rows.filter((row) => !row.loading).length;
  const allDone = total > 0 && done === total;
  const resolved = rows.filter((row) => row.coreView);
  const hasContent = resolved.length > 0;
  const scopeLabel = showStarredOnly ? "星标频道" : "订阅频道";
  const timeScopeLabel = showTodayOnly ? "今天" : `过去 ${PERSONAL_DIGEST_WINDOW_HOURS} 小时`;

  const cardData: PersonalDigest = {
    date,
    windowLabel,
    found: hasContent,
    overall:
      total > 0
        ? `${timeScopeLabel}你的${scopeLabel}里有 ${total} 个频道有新动态，重点见下。`
        : `${timeScopeLabel}你的${scopeLabel}动态不多。`,
    channels: resolved.map((row) => ({
      channelId: row.channelId,
      name: row.name,
      coreView: row.coreView as string,
      attitude: row.attitude ?? "中性",
      evidence: row.evidence ?? [],
      sourceMessageCount: row.sourceMessageCount ?? 0,
      inputTokens: row.inputTokens ?? 0,
    })),
    subscribedCount: subscribedCount ?? 0,
    asOf: asOf || new Date().toISOString(),
    disclaimer,
  };

  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 md:max-w-3xl">
      <div className="mb-4 text-center">
        <h1 className="text-xl font-bold text-slate-900">我的贴身简报</h1>
        <p className="mt-1 text-sm text-slate-500">
          AI 逐个汇总你{showStarredOnly ? "星标" : "订阅"}频道{showTodayOnly ? "今天" : `过去 ${PERSONAL_DIGEST_WINDOW_HOURS} 小时`}的动态
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
          <label className="inline-flex cursor-pointer select-none items-center gap-2 rounded-full border border-amber-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm transition hover:border-amber-300 hover:bg-amber-50/50">
            <input
              type="checkbox"
              checked={showStarredOnly}
              onChange={(event) => handleStarredOnlyChange(event.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-amber-500 focus:ring-amber-400"
            />
            <Star
              className={`h-4 w-4 ${showStarredOnly ? "text-amber-500" : "text-slate-300"}`}
              fill={showStarredOnly ? "currentColor" : "none"}
            />
            <span className="font-medium">只看星标频道</span>
            {!listLoading && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs tabular-nums text-slate-500">
                {starredAvailableCount}/{availableChannelCount}
              </span>
            )}
          </label>

          <label className="inline-flex cursor-pointer select-none items-center gap-2 rounded-full border border-sky-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm transition hover:border-sky-300 hover:bg-sky-50/50">
            <input
              type="checkbox"
              checked={showTodayOnly}
              onChange={(event) => handleTodayOnlyChange(event.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-sky-500 focus:ring-sky-400"
            />
            <Calendar className={`h-4 w-4 ${showTodayOnly ? "text-sky-600" : "text-slate-300"}`} />
            <span className="font-medium">只看今天</span>
          </label>
        </div>
      </div>

      {listLoading && (
        <div className="flex flex-col items-center justify-center py-20 text-slate-400">
          <Loader2 className="h-8 w-8 animate-spin" />
          <p className="mt-3 text-sm">正在整理你的{scopeLabel}...</p>
        </div>
      )}

      {!listLoading && listError && (
        <div className="rounded-xl border border-rose-100 bg-rose-50 p-5 text-center text-sm text-rose-600">{listError}</div>
      )}

      {!listLoading && !listError && subscribedCount === 0 && (
        <div className="rounded-xl border border-gray-200 bg-white p-6 text-center">
          <p className="text-sm text-slate-500">你还没有订阅任何频道，订阅几个就能收到贴身简报了。</p>
          <Link
            href="/channels"
            className="mt-4 inline-block rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700"
          >
            去订阅频道
          </Link>
        </div>
      )}

      {!listLoading && !listError && subscribedCount !== 0 && showStarredOnly && starredAvailableCount === 0 && (
        <div className="rounded-xl border border-amber-100 bg-amber-50 p-6 text-center text-sm text-amber-700">
          当前没有星标频道在这个时间窗口内产生内容。可以取消筛选查看全部订阅频道。
        </div>
      )}

      {!listLoading && !listError && subscribedCount !== 0 && total === 0 && (!showStarredOnly || starredAvailableCount > 0) && (
        <div className="rounded-xl border border-gray-200 bg-white p-6 text-center text-sm text-slate-500">
          你的{scopeLabel}{showTodayOnly ? "今天" : `过去 ${PERSONAL_DIGEST_WINDOW_HOURS} 小时`}内容较少，暂无简报。
        </div>
      )}

      {!listLoading && !listError && total > 0 && (
        <>
          {!allDone && (
            <div className="mb-3 rounded-xl border border-sky-100 bg-sky-50/60 px-4 py-3">
              <div className="flex items-center gap-2 text-sm font-medium text-sky-700">
                <Loader2 className="h-4 w-4 animate-spin" />
                正在逐个总结频道 {done}/{total}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {rows.map((row) => (
                  <span
                    key={row.channelId}
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${
                      row.loading
                        ? "bg-white text-slate-400"
                        : row.coreView
                          ? "bg-emerald-50 text-emerald-600"
                          : "bg-slate-100 text-slate-400"
                    }`}
                  >
                    {row.loading && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
                    {row.name}
                  </span>
                ))}
              </div>
            </div>
          )}

          {allDone && !hasContent ? (
            <div className="rounded-xl border border-gray-200 bg-white p-6 text-center text-sm text-slate-500">
              你的{scopeLabel}{showTodayOnly ? "今天" : `过去 ${PERSONAL_DIGEST_WINDOW_HOURS} 小时`}动态不多，暂无可总结的内容。
            </div>
          ) : allDone ? (
            <ShareableCardView
              renderCard={({ cardId, desktop }) => <PersonalDigestCard data={cardData} cardId={cardId} desktop={desktop} />}
              shareFilename={`${date}-我的简报.png`}
              canShare={hasContent}
            />
          ) : (
            <PersonalDigestCard data={cardData} />
          )}
        </>
      )}
    </div>
  );
}
