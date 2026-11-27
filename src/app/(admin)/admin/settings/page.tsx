"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  LARK_RATE_LIMIT_PER_MINUTE,
  MIN_INTERVAL_SECONDS,
  POLL_TIER_DESCRIPTIONS,
  POLL_TIER_INTERVAL_KEYS,
  POLL_TIER_LABELS,
  POLL_TIERS,
  SAFE_CALLS_PER_MINUTE,
  projectCallsPerMinute,
  type PollTier,
} from "@/lib/poll-tier";

const TODAY = new Date();
const ISSUE_DATE = TODAY.toLocaleDateString("zh-CN", {
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "long",
});

type IntervalDraft = Record<PollTier, string>;
type MessageDraft = Record<PollTier, string>;

type RuntimeStats = { wallMs: number; tasks: number | null; at: string } | null;

/** 后台保存的运行时密钥状态（只回掩码）。 */
type SecretStatus = {
  configured: boolean;
  source: "db" | "env" | "none";
  masked: string | null;
  endpoint: string;
  updatedAt: string | null;
};

const EMPTY_MESSAGES: MessageDraft = { fast: "", normal: "", slow: "" };

export default function AdminSettingsPage() {
  const [now, setNow] = useState(() => new Date());
  const [intervals, setIntervals] = useState<IntervalDraft>({
    fast: "",
    normal: "",
    slow: "",
  });
  const [messages, setMessages] = useState<MessageDraft>(EMPTY_MESSAGES);
  const [savingTier, setSavingTier] = useState<PollTier | null>(null);
  const [channelCounts, setChannelCounts] = useState<Record<PollTier, number> | null>(null);
  const [runtimeStats, setRuntimeStats] = useState<Record<PollTier, RuntimeStats>>({
    fast: null,
    normal: null,
    slow: null,
  });
  const [loading, setLoading] = useState(false);
  const [secretStatus, setSecretStatus] = useState<SecretStatus | null>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [endpointDraft, setEndpointDraft] = useState("");
  const [savingSecret, setSavingSecret] = useState(false);
  const [secretMessage, setSecretMessage] = useState("");

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    loadSettings();
    loadSecretStatus();
  }, []);

  const loadSecretStatus = async () => {
    try {
      const res = await fetch("/api/admin/settings/runtime-secrets");
      if (!res.ok) return;
      const status = (await res.json()) as SecretStatus;
      setSecretStatus(status);
      // 只回显掩码 —— 明文不留在页面里，也不回填到输入框。
      setEndpointDraft("");
    } catch (error) {
      console.error("Failed to load runtime secret status:", error);
    }
  };

  const saveSecret = async (payload: { apiKey?: string; endpoint?: string }) => {
    setSavingSecret(true);
    setSecretMessage("");
    try {
      const res = await fetch("/api/admin/settings/runtime-secrets", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        setSecretMessage("保存失败");
        return;
      }
      const status = (await res.json()) as SecretStatus;
      setSecretStatus(status);
      setApiKeyDraft("");
      setEndpointDraft("");
      setSecretMessage("✓ 已保存，Web 端立刻生效，采集端下一次拉取（约 1 分钟内）生效");
    } catch (error) {
      console.error("Failed to save runtime secret:", error);
      setSecretMessage("保存失败");
    } finally {
      setSavingSecret(false);
    }
  };

  const loadSettings = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/settings");
      if (res.ok) {
        const settings = await res.json();
        setIntervals({
          fast: String(settings[POLL_TIER_INTERVAL_KEYS.fast] ?? settings.fetch_interval_seconds ?? "15"),
          normal: String(settings[POLL_TIER_INTERVAL_KEYS.normal] ?? settings.fetch_interval_seconds ?? "60"),
          slow: String(settings[POLL_TIER_INTERVAL_KEYS.slow] ?? settings.fetch_interval_seconds ?? "60"),
        });

        // 每档实测一轮耗时 —— 采集侧回传，存在 SystemSettings 里。
        const stats: Record<PollTier, RuntimeStats> = { fast: null, normal: null, slow: null };
        for (const tier of POLL_TIERS) {
          const raw = settings[`runtime_stats_${tier}`];
          if (!raw) continue;
          try {
            const parsed = JSON.parse(raw);
            if (typeof parsed?.wallMs === "number") {
              stats[tier] = {
                wallMs: parsed.wallMs,
                tasks: typeof parsed.tasks === "number" ? parsed.tasks : null,
                at: typeof parsed.at === "string" ? parsed.at : "",
              };
            }
          } catch {
            // 存坏了就当没测过
          }
        }
        setRuntimeStats(stats);
      }
    } catch (error) {
      console.error("Failed to load settings:", error);
    } finally {
      setLoading(false);
    }
  };

  // 频道数量按档位统计 —— 让"这个间隔会影响多少频道"一目了然。
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/channels");
        if (!res.ok) return;
        const channels = await res.json();
        const list = Array.isArray(channels) ? channels : (channels?.channels ?? []);
        const counts: Record<PollTier, number> = { fast: 0, normal: 0, slow: 0 };
        for (const channel of list as Array<{ pollTier?: string | null }>) {
          const tier = (channel.pollTier ?? "normal") as PollTier;
          counts[tier === "fast" || tier === "slow" ? tier : "normal"] += 1;
        }
        if (!cancelled) setChannelCounts(counts);
      } catch (error) {
        console.error("Failed to load channel tier counts:", error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const saveTier = async (tier: PollTier) => {
    const interval = parseInt(intervals[tier]);
    if (isNaN(interval) || interval < MIN_INTERVAL_SECONDS) {
      setMessages((prev) => ({
        ...prev,
        [tier]: `错误：间隔必须至少为 ${MIN_INTERVAL_SECONDS} 秒`,
      }));
      return;
    }

    setSavingTier(tier);
    setMessages((prev) => ({ ...prev, [tier]: "" }));

    try {
      const res = await fetch("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: POLL_TIER_INTERVAL_KEYS[tier],
          value: interval.toString(),
        }),
      });

      if (res.ok) {
        setMessages((prev) => ({
          ...prev,
          [tier]: `✓ 已保存：${POLL_TIER_LABELS[tier]}档每 ${interval} 秒拉取一次`,
        }));
        setTimeout(() => {
          setMessages((prev) => ({ ...prev, [tier]: "" }));
        }, 3000);
      } else {
        setMessages((prev) => ({ ...prev, [tier]: "保存失败" }));
      }
    } catch (error) {
      console.error("Failed to save:", error);
      setMessages((prev) => ({ ...prev, [tier]: "保存失败" }));
    } finally {
      setSavingTier(null);
    }
  };

  const clockTime = now.toLocaleTimeString("zh-CN", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  // 每档预计每分钟打多少次飞书接口 —— 对照官方频控 1000 次/分钟。
  const budget = useMemo(() => {
    const perTier: Record<PollTier, number> = { fast: 0, normal: 0, slow: 0 };
    let total = 0;
    for (const tier of POLL_TIERS) {
      const count = channelCounts?.[tier] ?? 0;
      const seconds = parseInt(intervals[tier]);
      const calls = projectCallsPerMinute(count, seconds);
      perTier[tier] = calls;
      total += calls;
    }
    return { perTier, total };
  }, [channelCounts, intervals]);

  return (
    <div className="w-full bg-paper text-ink">
      <header className="border-b-2 border-ink pb-4 mb-6">
        <div className="flex items-baseline gap-2 mb-2">
          <span className="font-display italic text-ft-red text-lg font-black leading-none">§</span>
          <h1 className="font-serif-cn text-3xl md:text-4xl font-black tracking-tight leading-none">
            系统设置
          </h1>
        </div>
        <p className="font-serif-cn text-sm text-ink-mute mt-2">系统参数</p>
      </header>

      <section className="mb-10 grid grid-cols-1 md:grid-cols-3 border-y border-ink divide-y md:divide-y-0 md:divide-x divide-ink">
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">
            System · Edition
          </p>
          <p className="font-display text-3xl md:text-4xl font-black leading-none">
            海鲸 · Whale <span className="text-ink-mute">v0.1</span>
          </p>
          <p className="font-serif-cn text-xs text-ink-mute mt-2">飞书频道订阅平台</p>
        </div>
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">
            Server · Date
          </p>
          <p className="font-mono text-2xl md:text-3xl font-bold leading-none tabular-nums">{clockTime}</p>
          <p className="font-serif-cn text-xs text-ink-mute mt-2">{ISSUE_DATE}</p>
        </div>
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">
            Mode · 同步策略
          </p>
          <p className="font-display text-3xl md:text-4xl font-black leading-none text-ink-mute">
            Tiered
          </p>
          <p className="font-serif-cn text-xs text-ink-mute mt-2">分档动态间隔拉取</p>
        </div>
      </section>

      <div className="flex items-baseline justify-between mb-4">
        <h2 className="font-serif-cn text-2xl md:text-3xl font-bold">
          可配置项 · Settings
        </h2>
      </div>

      <div className="border border-ink p-6">
        <div className="space-y-8">
          <p className="font-serif-cn text-sm text-ink-mute border-l-2 border-ink pl-3">
            采集 worker 按「拉取档位」分成三条独立通道，各自跑自己的定时器。
            高频档只服务 7×24 快讯这类频道，慢速档（研报 / 中长线）可以放慢到 60 秒以上，
            不会拖慢快讯的时效。档位在
            <span className="font-mono text-xs"> 管理后台 → 频道管理 </span>
            里逐个设置。
          </p>

          {POLL_TIERS.map((tier) => {
            const count = channelCounts ? channelCounts[tier] : null;
            const message = messages[tier];
            const stats = runtimeStats[tier];
            const measuredSec = stats ? stats.wallMs / 1000 : null;
            const configured = parseInt(intervals[tier]);
            const belowMeasured =
              measuredSec !== null &&
              Number.isFinite(configured) &&
              configured > 0 &&
              configured < measuredSec;
            return (
              <div key={tier} className="space-y-3">
                <Label htmlFor={`interval-${tier}`} className="font-serif-cn text-lg font-bold">
                  {POLL_TIER_LABELS[tier]}档拉取间隔（秒）
                  {count !== null && (
                    <span className="font-mono text-xs font-normal text-ink-mute ml-2">
                      {count} 个频道
                    </span>
                  )}
                </Label>
                <p className="font-serif-cn text-sm text-ink-mute">
                  {POLL_TIER_DESCRIPTIONS[tier]}，最小 {MIN_INTERVAL_SECONDS} 秒
                </p>
                <div className="flex gap-3 items-start">
                  <Input
                    id={`interval-${tier}`}
                    type="number"
                    min={String(MIN_INTERVAL_SECONDS)}
                    value={intervals[tier]}
                    onChange={(e) =>
                      setIntervals((prev) => ({ ...prev, [tier]: e.target.value }))
                    }
                    disabled={loading || savingTier !== null}
                    className="max-w-xs"
                  />
                  <Button
                    onClick={() => saveTier(tier)}
                    disabled={loading || savingTier !== null}
                    className="bg-ink text-paper hover:bg-ink/90"
                  >
                    {savingTier === tier ? "保存中..." : "保存"}
                  </Button>
                </div>
                {stats && (
                  <p className="font-mono text-[11px] text-ink-mute">
                    最近一轮实测{" "}
                    <span className="text-ink font-bold">
                      {measuredSec!.toFixed(1)} 秒
                    </span>
                    {stats.tasks !== null && `（${stats.tasks} 个频道）`}
                    {stats.at && ` · ${new Date(stats.at).toLocaleString("zh-CN")}`}
                  </p>
                )}
                {count !== null && count > 0 && (
                  <p className="font-mono text-[11px] text-ink-mute">
                    预计每分钟打飞书接口{" "}
                    <span
                      className={
                        budget.perTier[tier] > SAFE_CALLS_PER_MINUTE
                          ? "text-ft-red font-bold"
                          : "text-ink font-bold"
                      }
                    >
                      {budget.perTier[tier]} 次
                    </span>
                    （{count} 个频道 × 每 {intervals[tier] || "?"} 秒一轮）
                  </p>
                )}
                {belowMeasured && (
                  <p className="font-serif-cn text-sm text-amber-700">
                    间隔（{configured} 秒）短于这一档实测一轮的耗时（
                    {measuredSec!.toFixed(1)} 秒）。批处理是阻塞的 —— 实际延迟仍然由
                    一轮的耗时决定，设得更小只会让采集连轴转、白烧 CPU。
                  </p>
                )}
                {message && (
                  <p
                    className={`font-serif-cn text-sm ${message.startsWith("✓") ? "text-green-700" : "text-red-700"}`}
                  >
                    {message}
                  </p>
                )}
              </div>
            );
          })}

          <div className="border-t border-ink/15 pt-5 space-y-2">
            <p className="font-mono text-[11px] uppercase tracking-widest text-ink-mute">
              飞书接口预算 · Lark API budget
            </p>
            <p className="font-serif-cn text-sm text-ink-soft">
              三档合计预计每分钟调用飞书接口{" "}
              <span
                className={
                  budget.total > SAFE_CALLS_PER_MINUTE
                    ? "text-ft-red font-bold"
                    : "text-ink font-bold"
                }
              >
                {budget.total} 次
              </span>
              。飞书开放平台对「获取会话历史消息」的频控是{" "}
              <span className="font-mono">{LARK_RATE_LIMIT_PER_MINUTE} 次/分钟</span>
              （同时 50 次/秒），安全线取 80% = {SAFE_CALLS_PER_MINUTE} 次/分钟。
            </p>
            {budget.total > SAFE_CALLS_PER_MINUTE && (
              <p className="font-serif-cn text-sm text-ft-red">
                超出安全线。采集侧有跨进程令牌桶兜底（默认 15 次/秒），超了会被限速、
                批次被拉长，实际延迟反而变差 —— 建议把某个档位的间隔调大，或减少该档的频道数。
              </p>
            )}
            <p className="font-serif-cn text-xs text-ink-mute">
              估算按「每频道每轮 1 次调用」算，是下限；频道积压时消息列表要翻页，实际会更高。
            </p>
          </div>
        </div>
      </div>

      <div className="flex items-baseline justify-between mb-4 mt-12">
        <h2 className="font-serif-cn text-2xl md:text-3xl font-bold">
          运行时密钥 · Runtime Keys
        </h2>
      </div>

      <div className="border border-ink p-6">
        <div className="space-y-6">
          <p className="font-serif-cn text-sm text-ink-mute border-l-2 border-ink pl-3">
            MiniMax 的 API Key 和 OCR 端点。改这里，Web 端和采集端一起换 ——
            采集端每隔一段时间从 Web 拉同一份配置，两边不会只改一边。
            留空则回落到服务器上的环境变量。
          </p>

          <div className="space-y-3">
            <Label htmlFor="minimax-api-key" className="font-serif-cn text-lg font-bold">
              MiniMax API Key
              {secretStatus && (
                <span className="font-mono text-xs font-normal text-ink-mute ml-2">
                  {secretStatus.source === "db"
                    ? "当前使用后台配置"
                    : secretStatus.source === "env"
                      ? "当前使用环境变量"
                      : "未配置"}
                  {secretStatus.masked ? ` · ${secretStatus.masked}` : ""}
                </span>
              )}
            </Label>
            <Input
              id="minimax-api-key"
              type="password"
              autoComplete="off"
              placeholder="留空 = 沿用环境变量"
              value={apiKeyDraft}
              onChange={(event) => setApiKeyDraft(event.target.value)}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                onClick={() => saveSecret({ apiKey: apiKeyDraft })}
                disabled={savingSecret || !apiKeyDraft.trim()}
              >
                {savingSecret ? "保存中…" : "保存 Key"}
              </Button>
              <Button
                variant="outline"
                onClick={() => saveSecret({ apiKey: "" })}
                disabled={savingSecret || secretStatus?.source !== "db"}
              >
                清除覆盖（回到环境变量）
              </Button>
              {secretMessage && (
                <span className="font-serif-cn text-sm text-ink-soft">{secretMessage}</span>
              )}
            </div>
          </div>

          <div className="space-y-3">
            <Label htmlFor="minimax-ocr-endpoint" className="font-serif-cn text-lg font-bold">
              OCR 端点
              {secretStatus && (
                <span className="font-mono text-xs font-normal text-ink-mute ml-2">
                  {secretStatus.endpoint}
                </span>
              )}
            </Label>
            <Input
              id="minimax-ocr-endpoint"
              type="text"
              autoComplete="off"
              placeholder="留空 = 沿用环境变量 / 官方默认"
              value={endpointDraft}
              onChange={(event) => setEndpointDraft(event.target.value)}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                onClick={() => saveSecret({ endpoint: endpointDraft })}
                disabled={savingSecret || !endpointDraft.trim()}
              >
                {savingSecret ? "保存中…" : "保存端点"}
              </Button>
              <Button
                variant="outline"
                onClick={() => saveSecret({ endpoint: "" })}
                disabled={savingSecret}
              >
                清除覆盖
              </Button>
            </div>
            <p className="font-serif-cn text-xs text-ink-mute">
              默认直连 MiniMax 官方端点（不走任何自建代理 —— 本机代理随时可能关）。
            </p>
          </div>
        </div>
      </div>

      <footer className="mt-12 pt-4 border-t border-ink flex items-baseline justify-between">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
          © 编辑部 · Settings
        </p>
        <p className="font-display italic text-xs text-ink-mute">
          Configure your workflow.
        </p>
      </footer>
    </div>
  );
}
