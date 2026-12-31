"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";

/**
 * 待确认队列（#130）：规则判出的买卖候选里，被静默丢弃的那些。
 *
 * 默认只看「未评审 / 无汇总 / 被拒」的候选；每行可一键改判，
 * 改判走既有的 SignalOverride + 模拟盘重放路径。
 */

type Candidate = {
  id: string;
  channelId: string;
  channelName: string | null;
  messageId: string;
  sourceTable: string;
  sourceId: string;
  signalContextVersion: number;
  ruleAction: string;
  publishedDate: string | null;
  signalAt: string | null;
  digestVerdict: string;
  eligibilitySource: string;
  eligibilityReason: string;
  executable: boolean;
  dropReason: string | null;
  subjectResolved: boolean;
  subjectCode: string | null;
  subjectName: string | null;
  subjectNote: string | null;
  content: string | null;
  ruleVersion: string | null;
  updatedAt: string;
  overrideKind: string | null;
};

type ChannelOption = { channelId: string; channelName: string | null };

/** 收盘归档后的汇总缺口（#136）。 */
type DigestGapChannel = { channelId: string; channel: string; candidateCount: number };
type DigestGapSession = {
  tradingDate: string;
  checkedAt: string;
  retried: boolean;
  recovered: number;
  missing: DigestGapChannel[];
};
type DigestGapState = { updatedAt: string; sessions: DigestGapSession[] };

/** 一轮汇总里一个失败频道/批次的记录（#136 / #140）。 */
type DigestFailure = {
  channelId: string;
  channel: string;
  sessionDate?: string | null;
  reason: string;
  detail: string;
  attempts: number;
  llmCalls: number;
  candidateCount: number;
  unreviewedCount: number;
};
/** 当日累积的所有轮次失败（带轮次时间），面板按轮分组展示。 */
type DigestFailureRound = DigestFailure & { roundAt: string };
type DigestFailureState = {
  sessionDate: string | null;
  /** 兼容旧格式：后端可能没有 rounds。 */
  rounds?: DigestFailureRound[];
  updatedAt: string;
  failures: DigestFailure[];
};

/** 把按轮累积的失败记录按「HH:mm（北京）」分组，便于看当天每一轮各失败了什么。 */
function groupDigestFailuresByRound(rounds: DigestFailureRound[]): Record<string, DigestFailureRound[]> {
  const groups: Record<string, DigestFailureRound[]> = {};
  for (const failure of rounds) {
    const label = failure.roundAt
      ? new Date(failure.roundAt).toLocaleTimeString("zh-CN", {
          timeZone: "Asia/Shanghai",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })
      : "时间未知";
    (groups[label] ??= []).push(failure);
  }
  return groups;
}

type Filters = {
  channelId: string;
  from: string;
  to: string;
  dropReason: string;
  digestVerdict: string;
  onlyDropped: boolean;
};

const DROP_REASON_OPTIONS = [
  { value: "", label: "全部丢弃原因" },
  { value: "digest_unreviewed", label: "LLM 未评审" },
  { value: "digest_noise", label: "LLM 判为噪音" },
  { value: "digest_missing", label: "当日无汇总" },
  { value: "missing_published_date", label: "缺少发布日期" },
  { value: "manual_override_veto", label: "人工改判否决" },
  { value: "channel_disabled", label: "频道已关闭信号" },
  { value: "other", label: "其他" },
];

const DIGEST_OPTIONS = [
  { value: "", label: "全部 digest 判定" },
  { value: "unreviewed", label: "未评审" },
  { value: "no_digest", label: "当日无汇总" },
  { value: "noise", label: "噪音" },
  { value: "confirmed", label: "已确认" },
];

const OVERRIDE_ACTIONS = [
  { kind: "buy", label: "改判买入" },
  { kind: "sell", label: "改判卖出" },
  { kind: "noise", label: "改判噪音" },
] as const;

/** 一条消息里需要管理员确认的歧义简称（#137）。 */
type AmbiguousOccurrence = {
  start: number;
  end: number;
  hintText: string;
  action: string;
  candidates: Array<{ code: string; name: string }>;
  quantityRatio?: number;
};

type OverrideKindValue = "buy" | "sell" | "noise";

/** 正在等待选择标的的改判。 */
type PendingAmbiguous = {
  messageId: string;
  kind: OverrideKindValue;
  sourceHash: string;
  occurrences: AmbiguousOccurrence[];
  selection: Record<string, string>;
};

const DROP_REASON_LABELS: Record<string, string> = Object.fromEntries(
  DROP_REASON_OPTIONS.filter((option) => option.value).map((option) => [option.value, option.label]),
);

const DIGEST_LABELS: Record<string, string> = Object.fromEntries(
  DIGEST_OPTIONS.filter((option) => option.value).map((option) => [option.value, option.label]),
);

function formatBeijingTime(value: string | null): string {
  if (!value) return "无锚点";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export default function AdminPaperCandidatesPage() {
  const [filters, setFilters] = useState<Filters>({
    channelId: "",
    from: "",
    to: "",
    dropReason: "",
    digestVerdict: "",
    onlyDropped: true,
  });
  const [items, setItems] = useState<Candidate[]>([]);
  const [channels, setChannels] = useState<ChannelOption[]>([]);
  const [digestGaps, setDigestGaps] = useState<DigestGapState | null>(null);
  const [digestFailures, setDigestFailures] = useState<DigestFailureState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingMessageId, setPendingMessageId] = useState<string | null>(null);
  const [ambiguous, setAmbiguous] = useState<PendingAmbiguous | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const [reloadToken, setReloadToken] = useState(0);

  const reload = useCallback(() => {
    setLoading(true);
    setReloadToken((token) => token + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (filters.channelId) params.set("channelId", filters.channelId);
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    if (filters.dropReason) params.set("dropReason", filters.dropReason);
    if (filters.digestVerdict) params.set("digestVerdict", filters.digestVerdict);
    params.set("onlyDropped", filters.onlyDropped ? "true" : "false");

    void (async () => {
      try {
        const response = await fetch(`/api/admin/paper-signal-candidates?${params.toString()}`, {
          cache: "no-store",
        });
        const data = (await response.json().catch(() => ({}))) as {
          items?: Candidate[];
          channels?: ChannelOption[];
          digestGaps?: DigestGapState | null;
          digestFailures?: DigestFailureState | null;
          error?: string;
        };
        if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
        if (cancelled) return;
        setItems(data.items ?? []);
        setChannels(data.channels ?? []);
        setDigestGaps(data.digestGaps ?? null);
        setDigestFailures(data.digestFailures ?? null);
        setError(null);
      } catch (loadError) {
        if (cancelled) return;
        setError(loadError instanceof Error ? loadError.message : "加载失败");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [filters, reloadToken]);

  const applyOverride = useCallback(
    async (
      messageId: string,
      kind: string | null,
      targets?: { sourceHash: string; targets: Array<{ start: number; end: number; code: string }> },
    ) => {
      setPendingMessageId(messageId);
      try {
        const response = kind
          ? await fetch("/api/admin/paper-signal-candidates/override", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                messageId,
                kind,
                ...(targets ? { sourceHash: targets.sourceHash, targets: targets.targets } : {}),
              }),
            })
          : await fetch(
              `/api/admin/paper-signal-candidates/override?messageId=${encodeURIComponent(messageId)}`,
              { method: "DELETE" },
            );
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
          occurrences?: Array<{ hintText: string; candidates: Array<{ code: string; name: string }> }>;
        };
        if (!response.ok) {
          if (data.error && data.occurrences?.length) {
            const choices = data.occurrences
              .map((occurrence) => {
                const labels = occurrence.candidates.map((candidate) => candidate.code).join(" / ");
                return `${occurrence.hintText}: ${labels}`;
              })
              .join("；");
            throw new Error(`${data.error}（${choices}）`);
          }
          throw new Error(data.error ?? `HTTP ${response.status}`);
        }
        toast.success(
          kind
            ? `已改判为「${kind}」${targets ? `（${targets.targets.length} 个标的）` : ""}，模拟盘重放任务已入队`
            : "已撤销改判，模拟盘重放任务已入队",
        );
        setAmbiguous(null);
        reload();
      } catch (overrideError) {
        toast.error(overrideError instanceof Error ? overrideError.message : "改判失败");
      } finally {
        setPendingMessageId(null);
      }
    },
    [reload],
  );

  /**
   * 只有 buy/sell 才可能带标的：先问服务端这条消息有没有歧义简称。
   * 有就展开候选下拉，没有就直接按原路径改判。
   */
  const beginOverride = useCallback(
    async (messageId: string, kind: OverrideKindValue) => {
      if (kind !== "buy" && kind !== "sell") {
        setAmbiguous(null);
        await applyOverride(messageId, kind);
        return;
      }
      setPendingMessageId(messageId);
      try {
        const params = new URLSearchParams({ messageId, kind });
        const response = await fetch(
          `/api/admin/paper-signal-candidates/override?${params.toString()}`,
          { cache: "no-store" },
        );
        const data = (await response.json().catch(() => ({}))) as {
          sourceHash?: string;
          occurrences?: AmbiguousOccurrence[];
          error?: string;
        };
        if (!response.ok) {
          throw new Error(data.error ?? `HTTP ${response.status}`);
        }
        const occurrences = data.occurrences ?? [];
        if (occurrences.length > 0) {
          setAmbiguous({
            messageId,
            kind,
            sourceHash: data.sourceHash ?? "",
            occurrences,
            selection: {},
          });
          return;
        }
      } catch (probeError) {
        setPendingMessageId(null);
        toast.error(probeError instanceof Error ? probeError.message : "读取标的信息失败");
        return;
      }
      setPendingMessageId(null);
      await applyOverride(messageId, kind);
    },
    [applyOverride],
  );

  const confirmAmbiguous = useCallback(async () => {
    if (!ambiguous) return;
    const targets = ambiguous.occurrences.map((occurrence) => ({
      start: occurrence.start,
      end: occurrence.end,
      code: ambiguous.selection[`${occurrence.start}|${occurrence.end}`] ?? "",
    }));
    if (targets.some((target) => target.code.length === 0)) {
      toast.error("每个歧义简称都要选择一个标的");
      return;
    }
    const { messageId, kind, sourceHash } = ambiguous;
    await applyOverride(messageId, kind, { sourceHash, targets });
  }, [ambiguous, applyOverride]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif-cn text-2xl font-black">待确认队列</h1>
          <p className="text-sm text-ink-soft">
            规则判出的买卖候选中，未评审 / 无汇总 / 被拒的条目。改判后走既有的 SignalOverride + 模拟盘重放路径。
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={reload} disabled={loading}>
          <RefreshCw className={loading ? "animate-spin" : undefined} />
          刷新
        </Button>
      </div>

      {digestGaps && digestGaps.sessions.some((session) => session.missing.length > 0) ? (
        <div className="border border-ft-red/40 p-4 text-sm">
          <div className="font-semibold">当日无汇总的频道（收盘归档校验）</div>
          <p className="text-xs text-ink-soft">
            这些频道当日有规则买卖候选，但归档时没有任何汇总记录 —— 它们的候选会落成 digest_missing。
            归档已经自动补跑过一次，仍缺的列在这里。
          </p>
          {digestGaps.sessions
            .filter((session) => session.missing.length > 0)
            .slice(0, 5)
            .map((session) => (
              <div key={session.tradingDate} className="mt-2">
                <div>
                  {session.tradingDate}（{session.retried ? "已自动补跑一次" : "未补跑"}，补回{" "}
                  {session.recovered} 个频道，仍缺 {session.missing.length} 个）
                </div>
                <ul className="list-inside list-disc text-xs text-ink-soft">
                  {session.missing.map((channel) => (
                    <li key={channel.channelId}>
                      {channel.channel}（候选 {channel.candidateCount} 条）
                    </li>
                  ))}
                </ul>
              </div>
            ))}
        </div>
      ) : null}

      {digestFailures &&
      ((digestFailures.rounds ?? []).length > 0 || digestFailures.failures.length > 0) ? (
        <div className="border border-ink/20 p-4 text-sm">
          <div className="font-semibold">
            当日汇总失败的频道（{digestFailures.sessionDate ?? "未知场次"}，共{" "}
            {(digestFailures.rounds ?? []).length || digestFailures.failures.length} 条，按轮累积）
          </div>
          <p className="text-xs text-ink-soft">
            盘中一天跑多轮，这里保留当天**所有轮次**的失败（含中途被预算截断的批次），不会被收盘补跑成功覆盖。
          </p>
          {Object.entries(
            (digestFailures.rounds ?? []).length > 0
              ? groupDigestFailuresByRound(digestFailures.rounds ?? [])
              : { "最近一轮": digestFailures.failures.map((failure) => ({ ...failure, roundAt: "" })) },
          )
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .slice(-6)
            .map(([roundLabel, failures]) => (
              <div key={roundLabel} className="mt-2">
                <div className="font-medium">{roundLabel}（{failures.length} 条）</div>
                <ul className="mt-1 space-y-1 text-xs text-ink-soft">
                  {failures.slice(0, 30).map((failure, index) => (
                    <li key={`${failure.channelId}-${failure.reason}-${index}`}>
                      {failure.channel || failure.channelId}：{failure.reason}（尝试 {failure.attempts} 次 / 调用{" "}
                      {failure.llmCalls} 次，候选 {failure.candidateCount} 条，未评审 {failure.unreviewedCount} 条）—{" "}
                      {failure.detail}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
        </div>
      ) : null}

      <div className="grid gap-3 border border-ink/20 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="space-y-1">
          <Label htmlFor="channelId">频道</Label>
          <select
            id="channelId"
            className="h-8 w-full border border-ink/20 bg-transparent px-2 text-sm"
            value={filters.channelId}
            onChange={(event) => setFilters((prev) => ({ ...prev, channelId: event.target.value }))}
          >
            <option value="">全部频道</option>
            {channels.map((channel) => (
              <option key={channel.channelId} value={channel.channelId}>
                {channel.channelName ?? channel.channelId}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="from">起始日期</Label>
          <Input
            id="from"
            type="date"
            value={filters.from}
            onChange={(event) => setFilters((prev) => ({ ...prev, from: event.target.value }))}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="to">结束日期</Label>
          <Input
            id="to"
            type="date"
            value={filters.to}
            onChange={(event) => setFilters((prev) => ({ ...prev, to: event.target.value }))}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="dropReason">丢弃原因</Label>
          <select
            id="dropReason"
            className="h-8 w-full border border-ink/20 bg-transparent px-2 text-sm"
            value={filters.dropReason}
            onChange={(event) => setFilters((prev) => ({ ...prev, dropReason: event.target.value }))}
          >
            {DROP_REASON_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="digestVerdict">digest 判定</Label>
          <select
            id="digestVerdict"
            className="h-8 w-full border border-ink/20 bg-transparent px-2 text-sm"
            value={filters.digestVerdict}
            onChange={(event) => setFilters((prev) => ({ ...prev, digestVerdict: event.target.value }))}
          >
            {DIGEST_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-end">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={filters.onlyDropped}
              onChange={(event) => setFilters((prev) => ({ ...prev, onlyDropped: event.target.checked }))}
            />
            只看被丢弃的候选
          </label>
        </div>
      </div>

      {error ? <p className="text-sm text-ft-red">加载失败：{error}</p> : null}

      <div className="overflow-x-auto border border-ink/20">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-ink/20 bg-paper-tint text-left">
              <th className="p-2">时间</th>
              <th className="p-2">频道</th>
              <th className="p-2">消息正文</th>
              <th className="p-2">规则动作</th>
              <th className="p-2">丢弃原因</th>
              <th className="p-2">标的解析</th>
              <th className="p-2">改判</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && !loading ? (
              <tr>
                <td className="p-4 text-ink-soft" colSpan={7}>
                  没有符合条件的候选。
                </td>
              </tr>
            ) : null}
            {items.map((item) => {
              const isExpanded = expanded[item.id] === true;
              const content = item.content ?? "";
              const busy = pendingMessageId === item.messageId;
              return (
                <tr key={item.id} className="border-b border-ink/10 align-top">
                  <td className="whitespace-nowrap p-2">
                    <div>{formatBeijingTime(item.signalAt)}</div>
                    <div className="text-xs text-ink-soft">{item.publishedDate ?? "无发布日"}</div>
                  </td>
                  <td className="p-2">{item.channelName ?? item.channelId}</td>
                  <td className="max-w-xl p-2">
                    <div className={isExpanded ? "whitespace-pre-wrap break-words" : "line-clamp-3 break-words"}>
                      {content || "（空）"}
                    </div>
                    {content.length > 120 ? (
                      <button
                        type="button"
                        className="mt-1 text-xs underline"
                        onClick={() =>
                          setExpanded((prev) => ({ ...prev, [item.id]: !isExpanded }))
                        }
                      >
                        {isExpanded ? "收起" : "展开"}
                      </button>
                    ) : null}
                  </td>
                  <td className="p-2">
                    <span className="font-mono text-xs uppercase">{item.ruleAction}</span>
                    <div className="text-xs text-ink-soft">digest：{DIGEST_LABELS[item.digestVerdict] ?? item.digestVerdict}</div>
                  </td>
                  <td className="p-2">
                    <div>{item.dropReason ? (DROP_REASON_LABELS[item.dropReason] ?? item.dropReason) : "可执行"}</div>
                    <div className="text-xs text-ink-soft">
                      {item.eligibilitySource} / {item.eligibilityReason}
                    </div>
                  </td>
                  <td className="p-2">
                    <div>{item.subjectResolved ? "已解析" : "未解析"}</div>
                    <div className="text-xs text-ink-soft">
                      {item.subjectCode ? `${item.subjectName ?? ""} ${item.subjectCode}` : item.subjectNote ?? "—"}
                    </div>
                  </td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-1">
                      {OVERRIDE_ACTIONS.map((action) => (
                        <Button
                          key={action.kind}
                          size="xs"
                          variant={item.overrideKind === action.kind ? "default" : "outline"}
                          disabled={busy}
                          onClick={() => void beginOverride(item.messageId, action.kind)}
                        >
                          {action.label}
                        </Button>
                      ))}
                      {item.overrideKind ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => {
                            setAmbiguous(null);
                            void applyOverride(item.messageId, null);
                          }}
                        >
                          撤销改判
                        </Button>
                      ) : null}
                    </div>
                    {item.overrideKind ? (
                      <div className="mt-1 text-xs text-ink-soft">当前改判：{item.overrideKind}</div>
                    ) : null}
                    {ambiguous?.messageId === item.messageId ? (
                      <div className="mt-2 w-64 rounded border border-amber-500/40 bg-amber-50/60 p-2 text-left">
                        <p className="mb-1 text-[10px] font-medium text-amber-800">
                          这条消息的简称对应多只股票，请逐个确认
                        </p>
                        {ambiguous.occurrences.map((occurrence) => {
                          const key = `${occurrence.start}|${occurrence.end}`;
                          return (
                            <label
                              key={key}
                              className="mb-1 flex items-center gap-1 text-[11px] text-ink-soft"
                            >
                              <span className="w-14 shrink-0 font-medium text-ink">
                                {occurrence.hintText}
                              </span>
                              <select
                                value={ambiguous.selection[key] ?? ""}
                                onChange={(event) => {
                                  const value = event.target.value;
                                  setAmbiguous((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          selection: { ...prev.selection, [key]: value },
                                        }
                                      : prev,
                                  );
                                }}
                                className="min-w-0 flex-1 rounded border border-ink/15 bg-white px-1 py-0.5 text-[11px] text-ink-mute outline-none focus:border-teal-900"
                              >
                                <option value="">选择标的…</option>
                                {occurrence.candidates.map((candidate) => (
                                  <option key={candidate.code} value={candidate.code}>
                                    {candidate.name} {candidate.code}
                                  </option>
                                ))}
                              </select>
                            </label>
                          );
                        })}
                        <div className="mt-1 flex items-center justify-end gap-1">
                          <Button size="xs" variant="ghost" onClick={() => setAmbiguous(null)}>
                            取消
                          </Button>
                          <Button
                            size="xs"
                            disabled={
                              busy ||
                              ambiguous.occurrences.some(
                                (occurrence) =>
                                  (ambiguous.selection[`${occurrence.start}|${occurrence.end}`] ?? "")
                                    .length === 0,
                              )
                            }
                            onClick={() => void confirmAmbiguous()}
                          >
                            确认改判
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-ink-soft">
        共 {items.length} 条（上限 500）。数据来自 PaperSignalCandidate 旁路表；改判后由既有的模拟盘重放任务刷新。
      </p>
    </div>
  );
}