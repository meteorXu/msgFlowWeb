"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Loader2, RefreshCcw, RotateCw, Search, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";

type OcrFailureItem = {
  id: string;
  allEventIds: string[];
  failureCount: number;
  channelId: string | null;
  channelName: string;
  feishuMsgId: string | null;
  messageCreatedAt: string | null;
  occurredAt: string;
  firstOccurredAt: string;
  rootImageKey: string;
  failedImageKey: string;
  segmentKey: string | null;
  stage: string;
  provider: string;
  status: string;
  errorType: string;
  allErrorTypes: string[];
  errorCode: string | null;
  fallbackReason: string | null;
  accountName: string | null;
  requestStatus: string;
  currentOcrStatus: string;
  currentOcrTextLength: number;
  latestRequest: {
    id: string;
    status: string;
    note: string | null;
    lastError: string | null;
    createdAt: string;
    completedAt: string | null;
  } | null;
  actionable: boolean;
};

type QueryState = {
  q: string;
  channelName: string;
  errorType: string;
  from: string;
  to: string;
  requestStatus: string;
  onlyActionable: boolean;
};

type ApiResponse = {
  items?: OcrFailureItem[];
  availableErrorTypes?: string[];
};

function getShanghaiTodayDateString() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const byType = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}

function getDefaultQuery(): QueryState {
  const shanghaiDate = getShanghaiTodayDateString();
  return {
    q: "",
    channelName: "",
    errorType: "all",
    from: `${shanghaiDate}T00:00`,
    to: `${shanghaiDate}T23:59`,
    requestStatus: "all",
    onlyActionable: true,
  };
}

const ERROR_TYPE_LABELS: Record<string, string> = {
  all: "全部错误",
  download_401: "下载 401",
  download_timeout: "下载超时",
  download_invalid_key: "下载 key 异常",
  download_error: "下载异常",
  provider_timeout: "OCR 超时",
  provider_truncated: "OCR 截断",
  provider_rejected: "OCR 拒绝",
  empty_result: "空结果",
  quality_rejected: "质量拒绝",
  long_split_error: "长图切分异常",
  retry_split: "重试切分",
  incomplete: "结果不完整",
  unknown: "未知异常",
};

const HIGH_RETRY_VALUE_ERROR_TYPES = new Set([
  "download_timeout",
  "download_error",
  "provider_timeout",
  "provider_truncated",
  "long_split_error",
]);

const LOW_RETRY_VALUE_ERROR_TYPES = new Set([
  "download_401",
  "download_invalid_key",
  "provider_rejected",
  "quality_rejected",
  "empty_result",
]);

function formatTime(value: string | null, withYear = false) {
  if (!value) return "未知";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const options: Intl.DateTimeFormatOptions = withYear
    ? { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }
    : { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" };
  return new Intl.DateTimeFormat("zh-CN", options).format(date);
}

function formatErrorTypeLabel(errorType: string) {
  return ERROR_TYPE_LABELS[errorType] ?? errorType.replace(/_/g, " ");
}

function errorTypeTone(errorType: string) {
  if (HIGH_RETRY_VALUE_ERROR_TYPES.has(errorType)) return "border-emerald-300 bg-emerald-50 text-emerald-900";
  if (LOW_RETRY_VALUE_ERROR_TYPES.has(errorType)) return "border-red-300 bg-red-50 text-red-900";
  return "border-amber-300 bg-amber-50 text-amber-900";
}

function retryValueLabel(errorType: string) {
  if (HIGH_RETRY_VALUE_ERROR_TYPES.has(errorType)) return "高重试收益";
  if (LOW_RETRY_VALUE_ERROR_TYPES.has(errorType)) return "低重试收益";
  return "待人工判断";
}

function statusTone(item: OcrFailureItem) {
  if (item.latestRequest?.status === "running") return "border-sky-300 bg-sky-50 text-sky-900";
  if (item.latestRequest?.status === "pending") return "border-amber-300 bg-amber-50 text-amber-900";
  return "border-ft-red/30 bg-red-50 text-ft-red";
}

export default function AdminOcrPage() {
  const [query, setQuery] = useState<QueryState>(() => getDefaultQuery());
  const [searchQuery, setSearchQuery] = useState<QueryState>(() => getDefaultQuery());
  const [rows, setRows] = useState<OcrFailureItem[]>([]);
  const [availableErrorTypes, setAvailableErrorTypes] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [searching, setSearching] = useState(false);
  const [reprocessingId, setReprocessingId] = useState<string | null>(null);
  const [bulkReprocessing, setBulkReprocessing] = useState(false);
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  // Upload state - for specific failure item
  const [uploadingItemId, setUploadingItemId] = useState<string | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const allSelected = rows.length > 0 && selectedIds.length === rows.length;
  const someSelected = selectedIds.length > 0 && !allSelected;

  const fetchUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (searchQuery.q.trim()) params.set("q", searchQuery.q.trim());
    if (searchQuery.channelName.trim()) params.set("channelName", searchQuery.channelName.trim());
    if (searchQuery.errorType && searchQuery.errorType !== "all") params.set("errorType", searchQuery.errorType);
    if (searchQuery.from) params.set("from", searchQuery.from);
    if (searchQuery.to) params.set("to", searchQuery.to);
    if (searchQuery.requestStatus && searchQuery.requestStatus !== "all") params.set("requestStatus", searchQuery.requestStatus);
    if (!searchQuery.onlyActionable) params.set("onlyActionable", "false");
    params.set("limit", "200");
    return `/api/admin/ocr-failures?${params.toString()}`;
  }, [searchQuery]);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  async function fetchRows(silent = false) {
    try {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      const res = await fetch(fetchUrl, {
        credentials: 'include',
      });
      if (res.status === 401) {
        toast.error("请先登录管理员");
        window.location.href = "/admin/login";
        return;
      }
      const data = (await res.json()) as ApiResponse;
      console.log('[OCR Debug] fetchRows Response:', data);
      setRows(Array.isArray(data.items) ? data.items : []);
      setAvailableErrorTypes(Array.isArray(data.availableErrorTypes) ? data.availableErrorTypes : []);
      setSelectedIds([]);
    } catch (error) {
      console.error("fetch ocr failures failed", error);
      toast.error("获取 OCR 失败记录失败");
    } finally {
      setLoading(false);
      setRefreshing(false);
      setSearching(false);
    }
  }

  async function handleSearch() {
    setSearching(true);
    setSearchQuery(query);
    // 触发立即搜索
    try {
      const params = new URLSearchParams();
      if (query.q.trim()) params.set("q", query.q.trim());
      if (query.channelName.trim()) params.set("channelName", query.channelName.trim());
      if (query.errorType && query.errorType !== "all") params.set("errorType", query.errorType);
      if (query.from) params.set("from", query.from);
      if (query.to) params.set("to", query.to);
      if (query.requestStatus && query.requestStatus !== "all") params.set("requestStatus", query.requestStatus);
      if (!query.onlyActionable) params.set("onlyActionable", "false");
      params.set("limit", "200");

      const res = await fetch(`/api/admin/ocr-failures?${params.toString()}`, {
        credentials: 'include',
      });
      if (res.status === 401) {
        toast.error("请先登录管理员");
        window.location.href = "/admin/login";
        return;
      }
      const data = (await res.json()) as ApiResponse;
      console.log('[OCR Debug] API Response:', data);
      setRows(Array.isArray(data.items) ? data.items : []);
      setAvailableErrorTypes(Array.isArray(data.availableErrorTypes) ? data.availableErrorTypes : []);
      setSelectedIds([]);
    } catch (error) {
      console.error("fetch ocr failures failed", error);
      toast.error("获取 OCR 失败记录失败");
    } finally {
      setSearching(false);
    }
  }

  useEffect(() => {
    if (searchQuery !== getDefaultQuery()) {
      fetchRows();
    }
  }, [fetchUrl]);

  async function handleReprocess(item: OcrFailureItem) {
    setReprocessingId(item.id);
    try {
      const res = await fetch(`/api/admin/ocr-failures/${item.id}/reprocess`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error || "标记重跑失败");
        return;
      }
      toast.success(data?.reused ? "已存在待执行重跑请求" : "已标记重新 OCR");
      fetchRows(true);
    } catch (error) {
      console.error("reprocess request failed", error);
      toast.error("标记重跑失败");
    } finally {
      setReprocessingId(null);
    }
  }

  async function handleBulkReprocess() {
    if (!selectedIds.length) return;
    setBulkReprocessing(true);
    try {
      const res = await fetch("/api/admin/ocr-failures/bulk-reprocess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error || "批量标记失败");
        return;
      }
      const created = Array.isArray(data?.created) ? data.created.length : 0;
      const reused = Array.isArray(data?.reused) ? data.reused.length : 0;
      const failed = Array.isArray(data?.failed) ? data.failed.length : 0;
      toast.success(`已处理 ${created + reused} 条${failed ? `，${failed} 条失败` : ""}`);
      setSelectedIds([]);
      fetchRows(true);
    } catch (error) {
      console.error("bulk reprocess failed", error);
      toast.error("批量标记失败");
    } finally {
      setBulkReprocessing(false);
    }
  }

  async function handleUploadForItem(item: OcrFailureItem) {
    if (!uploadFile) {
      toast.error("请先选择图片文件");
      return;
    }

    setUploadingItemId(item.id);
    try {
      const formData = new FormData();
      formData.append("file", uploadFile);
      formData.append("failureEventId", item.id);

      const res = await fetch("/api/admin/ocr-upload", {
        method: "POST",
        body: formData,
      });

      const data = await res.json().catch(() => null);

      if (!data?.success) {
        const errorMsg = data?.errors
          ? `OCR 失败: ${data.errors.map((e: {provider: string; error: string}) => `${e.provider}: ${e.error}`).join("; ")}`
          : data?.error || "上传 OCR 处理失败";
        toast.error(errorMsg);
        return;
      }

      toast.success(
        `OCR 处理成功！\n` +
        `提供商: ${data.provider || "unknown"}\n` +
        `模型: ${data.model || "unknown"}\n` +
        `延迟: ${data.latency || 0}ms\n` +
        `文本长度: ${data.ocrText?.length || 0} 字符`
      );
      setUploadFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      fetchRows(true);
    } catch (error) {
      console.error("upload ocr failed", error);
      toast.error("上传 OCR 处理失败");
    } finally {
      setUploadingItemId(null);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[360px] items-center justify-center">
        <div className="flex items-center gap-3 font-mono text-xs uppercase tracking-[0.2em] text-ink-mute">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading OCR Board
        </div>
      </div>
    );
  }

  return (
    <div className="w-full bg-paper text-ink">
      <header className="mb-6 border-b-2 border-ink pb-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="mb-2 flex items-baseline gap-2">
              <span className="font-display text-lg font-black italic text-ft-red">!</span>
              <h1 className="font-serif-cn text-3xl font-black tracking-tight sm:text-4xl">OCR 异常回灌</h1>
            </div>
            <p className="max-w-3xl font-serif-cn text-sm leading-6 text-ink-mute">
              本页只展示 OCR 失败记录。支持按频道、错误类型、时间窗口筛选，并对选中记录批量标记重新 OCR。
            </p>
          </div>
          <Button
            onClick={() => fetchRows(true)}
            disabled={refreshing}
            className="h-10 rounded-none bg-ink px-4 font-mono text-xs uppercase tracking-widest text-paper hover:bg-ink-soft"
          >
            {refreshing ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <RefreshCcw className="mr-2 h-3.5 w-3.5" />}
            Refresh
          </Button>
        </div>
      </header>

      <section className="mb-8 border border-ink">
        <div className="border-b border-ink bg-paper-tint px-5 py-3">
          <h2 className="font-mono text-[11px] uppercase tracking-[0.25em] text-ink-mute">Filter</h2>
        </div>
        <div className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-6">
          <div className="xl:col-span-2">
            <Label className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">频道 / imageKey / 错误片段</Label>
            <div className="relative mt-1.5">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-mute" />
              <Input
                value={query.q}
                onChange={(e) => setQuery((prev) => ({ ...prev, q: e.target.value }))}
                className="h-11 rounded-none border-ink/20 pl-9 focus-visible:border-ink"
                placeholder="支持频道名、imageKey、错误片段"
              />
            </div>
          </div>
          <div>
            <Label className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">频道名</Label>
            <Input
              value={query.channelName}
              onChange={(e) => setQuery((prev) => ({ ...prev, channelName: e.target.value }))}
              className="mt-1.5 h-11 rounded-none border-ink/20 focus-visible:border-ink"
              placeholder="私募机构圈"
            />
          </div>
          <div>
            <Label className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">错误类型</Label>
            <select
              value={query.errorType}
              onChange={(e) => setQuery((prev) => ({ ...prev, errorType: e.target.value }))}
              className="mt-1.5 h-11 w-full rounded-none border border-ink/20 bg-paper px-3 text-sm outline-none focus:border-ink"
            >
              <option value="all">{formatErrorTypeLabel("all")}</option>
              {availableErrorTypes.map((errorType) => (
                <option key={errorType} value={errorType}>
                  {formatErrorTypeLabel(errorType)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">消息开始时间</Label>
            <Input
              type="datetime-local"
              value={query.from}
              onChange={(e) => setQuery((prev) => ({ ...prev, from: e.target.value }))}
              className="mt-1.5 h-11 rounded-none border-ink/20 focus-visible:border-ink"
            />
          </div>
          <div>
            <Label className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">消息结束时间</Label>
            <Input
              type="datetime-local"
              value={query.to}
              onChange={(e) => setQuery((prev) => ({ ...prev, to: e.target.value }))}
              className="mt-1.5 h-11 rounded-none border-ink/20 focus-visible:border-ink"
            />
          </div>
          <div>
            <Label className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">请求状态</Label>
            <select
              value={query.requestStatus}
              onChange={(e) => setQuery((prev) => ({ ...prev, requestStatus: e.target.value }))}
              className="mt-1.5 h-11 w-full rounded-none border border-ink/20 bg-paper px-3 text-sm outline-none focus:border-ink"
            >
              <option value="all">全部</option>
              <option value="open">待处理</option>
              <option value="queued">已排队</option>
              <option value="running">执行中</option>
              <option value="failed">重试失败</option>
            </select>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-ink/10 px-4 py-3">
          <Button
            type="button"
            onClick={handleSearch}
            disabled={searching || loading}
            className="h-10 rounded-none bg-ink px-6 font-mono text-xs uppercase tracking-widest text-paper hover:bg-ink-soft disabled:cursor-not-allowed disabled:bg-ink/40"
          >
            {searching ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <Search className="mr-2 h-3.5 w-3.5" />}
            搜索
          </Button>
          <label className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-widest text-ink-mute">
            <input
              type="checkbox"
              checked={query.onlyActionable}
              onChange={(e) => setQuery((prev) => ({ ...prev, onlyActionable: e.target.checked }))}
              className="h-4 w-4 accent-ink"
            />
            仅看当前可处理
          </label>
          <label className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-widest text-ink-mute">
            <input
              ref={selectAllRef}
              type="checkbox"
              checked={allSelected}
              onChange={(e) => setSelectedIds(e.target.checked ? rows.map((row) => row.id) : [])}
              className="h-4 w-4 accent-ink"
            />
            全选当前列表
          </label>
          <span className="font-mono text-[11px] uppercase tracking-widest text-ink-pale">
            {rows.length.toLocaleString()} rows
          </span>
          <span className="font-mono text-[11px] uppercase tracking-widest text-ink-pale">
            {selectedIds.length.toLocaleString()} selected
          </span>
          <Button
            type="button"
            onClick={handleBulkReprocess}
            disabled={!selectedIds.length || bulkReprocessing}
            className="h-10 rounded-none bg-ink px-4 font-mono text-xs uppercase tracking-widest text-paper hover:bg-ink-soft disabled:cursor-not-allowed disabled:bg-ink/40"
          >
            {bulkReprocessing ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <RotateCw className="mr-2 h-3.5 w-3.5" />}
            批量标记重新 OCR
          </Button>
        </div>
      </section>

      <section className="border-t border-ink">
        {rows.length === 0 ? (
          <div className="border-b border-ink/15 py-16 text-center">
            <AlertTriangle className="mx-auto mb-4 h-10 w-10 text-ink-mute" />
            <p className="font-display text-3xl italic text-ink-mute">No OCR Incidents</p>
            <p className="mt-2 font-serif-cn text-sm text-ink-mute">当前筛选条件下没有待看的失败 OCR 记录。</p>
          </div>
        ) : (
          rows.map((item, index) => {
            const latest = item.latestRequest;
            const disabled = latest?.status === "pending" || latest?.status === "running";
            const checked = selectedIds.includes(item.id);
            return (
              <article key={item.id} className="border-b border-ink/15 px-1 py-5 transition-colors hover:bg-paper-tint/70">
                <div className="flex gap-4">
                  <div className="flex w-12 shrink-0 flex-col items-start gap-2 pt-1">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setSelectedIds((prev) =>
                          e.target.checked ? Array.from(new Set([...prev, item.id])) : prev.filter((id) => id !== item.id),
                        )
                      }
                      className="h-4 w-4 accent-ink"
                    />
                    <div className="font-display text-3xl font-black italic leading-none text-ink">
                      {String(index + 1).padStart(2, "0")}
                    </div>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start gap-2">
                      <h3 className="font-serif-cn text-lg font-bold leading-tight text-ink">{item.channelName}</h3>
                      {item.failureCount > 1 && (
                        <span className="border border-amber-500 bg-amber-50 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.2em] text-amber-900">
                          失败 {item.failureCount} 次
                        </span>
                      )}
                      <span className={`border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.2em] ${statusTone(item)}`}>
                        {latest?.status === "running" ? "执行中" : latest?.status === "pending" ? "已排队" : "待处理"}
                      </span>
                      <span className={`border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.2em] ${errorTypeTone(item.errorType)}`}>
                        {formatErrorTypeLabel(item.errorType)}
                      </span>
                      <span className={`border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.2em] ${errorTypeTone(item.errorType)}`}>
                        {retryValueLabel(item.errorType)}
                      </span>
                      {item.segmentKey && (
                        <span className="border border-ink/15 bg-paper px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
                          segment {item.segmentKey}
                        </span>
                      )}
                    </div>

                    <div className="mt-2 grid gap-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,0.9fr)]">
                      <div className="space-y-2">
                        <div className="grid gap-2 font-mono text-[11px] text-ink-mute sm:grid-cols-2 xl:grid-cols-4">
                          <div className="border border-ink/10 bg-paper px-2 py-2">
                            <div className="uppercase tracking-[0.2em] text-ink-pale">消息时间</div>
                            <div className="mt-1 text-ink">{formatTime(item.messageCreatedAt, true)}</div>
                          </div>
                          <div className="border border-ink/10 bg-paper px-2 py-2">
                            <div className="uppercase tracking-[0.2em] text-ink-pale">最新失败</div>
                            <div className="mt-1 text-ink">{formatTime(item.occurredAt, true)}</div>
                          </div>
                          <div className="border border-ink/10 bg-paper px-2 py-2">
                            <div className="uppercase tracking-[0.2em] text-ink-pale">Provider</div>
                            <div className="mt-1 text-ink">{item.provider}</div>
                          </div>
                          <div className="border border-ink/10 bg-paper px-2 py-2">
                            <div className="uppercase tracking-[0.2em] text-ink-pale">DB OCR</div>
                            <div className="mt-1 text-ink">
                              {item.currentOcrStatus} / {item.currentOcrTextLength.toLocaleString()}
                            </div>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-ink-pale">Image</p>
                          <p className="break-all font-mono text-xs text-ink">{item.rootImageKey}</p>
                          {item.feishuMsgId && <p className="break-all font-mono text-[11px] text-ink-mute">msg: {item.feishuMsgId}</p>}
                          {item.failureCount > 1 && (
                            <p className="font-mono text-[11px] text-amber-700">
                              该图片在 {formatTime(item.firstOccurredAt, true)} 至 {formatTime(item.occurredAt, true)} 期间失败 {item.failureCount} 次
                            </p>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-ink-pale">Error</p>
                          <p className="whitespace-pre-wrap font-serif-cn text-sm leading-6 text-ink">
                            {item.errorCode || item.fallbackReason || `${item.stage} / ${item.status}`}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-col justify-between gap-4 border border-ink/10 bg-paper p-4">
                        <div>
                          <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-ink-pale">Latest Retry</p>
                          {latest ? (
                            <div className="mt-2 space-y-2">
                              <p className="font-mono text-xs uppercase tracking-[0.15em] text-ink">{latest.status}</p>
                              <p className="font-mono text-[11px] text-ink-mute">{formatTime(latest.createdAt, true)}</p>
                              {latest.lastError && (
                                <p className="whitespace-pre-wrap font-serif-cn text-sm leading-6 text-ft-red">{latest.lastError}</p>
                              )}
                            </div>
                          ) : (
                            <p className="mt-2 font-serif-cn text-sm text-ink-mute">尚未创建重跑请求</p>
                          )}
                        </div>

                        <div className="space-y-3">
                          <Button
                            onClick={() => handleReprocess(item)}
                            disabled={disabled || reprocessingId === item.id}
                            className="w-full h-11 rounded-none bg-ink px-4 font-mono text-xs uppercase tracking-widest text-paper hover:bg-ink-soft disabled:cursor-not-allowed disabled:bg-ink/40"
                          >
                            {reprocessingId === item.id ? (
                              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RotateCw className="mr-2 h-3.5 w-3.5" />
                            )}
                            {disabled ? "已在重跑队列" : "标记重新 OCR"}
                          </Button>

                          <div className="border-t border-ink/10 pt-3">
                            <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.25em] text-ink-pale">手动上传图片</p>
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                              className="mb-2 w-full rounded-none border border-ink/20 bg-paper px-2 py-1.5 text-xs outline-none focus:border-ink file:mr-2 file:rounded-none file:border-0 file:bg-ink file:px-2 file:py-1 file:font-mono file:text-[10px] file:uppercase file:tracking-widest file:text-paper"
                              disabled={uploadingItemId === item.id}
                            />
                            <Button
                              onClick={() => handleUploadForItem(item)}
                              disabled={!uploadFile || uploadingItemId === item.id}
                              className="w-full h-9 rounded-none bg-ft-red px-3 font-mono text-[10px] uppercase tracking-widest text-paper hover:bg-ft-red/90 disabled:cursor-not-allowed disabled:bg-ink/40"
                            >
                              {uploadingItemId === item.id ? (
                                <Loader2 className="mr-2 h-3 w-3 animate-spin" />
                              ) : (
                                <Upload className="mr-2 h-3 w-3" />
                              )}
                              {uploadingItemId === item.id ? "处理中..." : "上传并 OCR"}
                            </Button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
