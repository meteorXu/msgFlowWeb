"use client";

import { useState } from "react";
import Link from "next/link";
import { FileText, Loader2, RefreshCw } from "lucide-react";

type GenerateResponse = {
  ok: boolean;
  key?: string;
  model?: string | null;
  mode?: string | null;
  window?: { startLabel: string; endLabel: string } | null;
  sourceCount?: number;
  messageCount?: number;
  error?: string | null;
};

export function BriefGenerateButton() {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<GenerateResponse | null>(null);

  async function handleGenerate() {
    if (loading) return;
    setLoading(true);
    setResult(null);

    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 300_000); // 增加到 5 分钟
      const res = await fetch("/api/brief/today/generate", {
        method: "POST",
        signal: controller.signal,
      });
      window.clearTimeout(timeout);
      const data = (await res.json()) as GenerateResponse;
      setResult(data);
    } catch (error) {
      const message = error instanceof Error ? error.message : "request_failed";
      setResult({ ok: false, error: message });
    } finally {
      setLoading(false);
    }
  }

  const hasWindow = result?.window?.startLabel && result.window.endLabel;

  return (
    <div className="flex flex-col items-start gap-2 sm:items-end">
      <button
        type="button"
        onClick={handleGenerate}
        disabled={loading}
        className="group inline-flex min-h-10 items-center gap-2 border border-ink bg-ink px-4 py-2 font-serif-cn text-sm font-bold text-paper shadow-[3px_3px_0_0_var(--ft-red)] transition-transform hover:-translate-y-0.5 disabled:cursor-wait disabled:opacity-60 disabled:hover:translate-y-0"
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <RefreshCw className="h-4 w-4 transition-transform group-hover:rotate-45" aria-hidden="true" />
        )}
        {loading ? "生成中" : "立即生成盘前早知道"}
      </button>

      {result && (
        <div className="max-w-full text-left font-serif-cn text-xs leading-5 text-ink-mute sm:max-w-[420px] sm:text-right">
          {result.ok ? (
            <>
              <span className="text-ft-red">已生成</span>
              {hasWindow ? ` · ${result.window?.startLabel} 至 ${result.window?.endLabel}` : ""}
              {typeof result.messageCount === "number" ? ` · ${result.messageCount} 条消息` : ""}
              <Link
                href="/brief/today"
                className="ml-2 inline-flex items-center gap-1 border-b border-ink/30 text-ink transition-colors hover:border-ft-red hover:text-ft-red"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                查看
              </Link>
            </>
          ) : (
            <span className="text-ft-red">生成失败: {result.error || "unknown_error"}</span>
          )}
        </div>
      )}
    </div>
  );
}
