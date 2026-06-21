"use client";

import { useState } from "react";
import { Loader2, Send, Sparkles } from "lucide-react";
import type { AskAnswer } from "@/lib/ask-haijing";

const SUGGESTIONS = ["今天大盘为什么这么走?", "最近半导体板块大家怎么看?", "宁德时代最近群里在聊啥?"];

interface Turn {
  question: string;
  answer?: AskAnswer;
  loading: boolean;
  error?: string;
}

export default function AskPage() {
  const [input, setInput] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);

  async function ask(q: string) {
    const question = q.trim();
    if (question.length < 2 || busy) return;
    setBusy(true);
    setInput("");
    const idx = turns.length;
    setTurns((t) => [...t, { question, loading: true }]);
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(d?.message || (res.status === 401 ? "请先登录后使用" : "海鲸暂时答不上来"));
      }
      const answer = (await res.json()) as AskAnswer;
      setTurns((t) => t.map((x, i) => (i === idx ? { ...x, loading: false, answer } : x)));
    } catch (e) {
      const msg = e instanceof Error ? e.message : "出错了";
      setTurns((t) => t.map((x, i) => (i === idx ? { ...x, loading: false, error: msg } : x)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex h-[calc(100dvh-8rem)] w-full max-w-2xl flex-col px-4 py-5">
      <div className="mb-3 flex items-center gap-2">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-50 text-sky-600">
          <Sparkles className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-lg font-bold text-slate-900">问海鲸</h1>
          <p className="text-xs text-slate-500">基于一线大佬 / 机构群讨论,用人话回答你的盘面问题</p>
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto pb-4">
        {turns.length === 0 && (
          <div className="pt-6">
            <p className="mb-2 text-xs text-slate-400">试试这样问</p>
            <div className="flex flex-col gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  onClick={() => ask(s)}
                  className="rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-left text-sm text-slate-600 hover:border-sky-300 hover:text-sky-700"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((t, i) => (
          <div key={i} className="space-y-2">
            <div className="flex justify-end">
              <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-sky-600 px-4 py-2 text-sm text-white">{t.question}</div>
            </div>
            <div className="flex justify-start">
              <div className="max-w-[90%] rounded-2xl rounded-bl-sm border border-gray-200 bg-white px-4 py-3 shadow-sm">
                {t.loading ? (
                  <div className="flex items-center gap-2 text-sm text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin" /> 海鲸正在翻群里的讨论…
                  </div>
                ) : t.error ? (
                  <p className="text-sm text-rose-600">{t.error}</p>
                ) : t.answer ? (
                  <>
                    <p className="text-[15px] leading-7 text-slate-800">{t.answer.answer}</p>
                    {t.answer.sources.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {t.answer.sources.map((s, j) => (
                          <span key={j} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
                            {s}
                          </span>
                        ))}
                      </div>
                    )}
                    <p className="mt-2 text-[10px] leading-4 text-slate-400">{t.answer.disclaimer}</p>
                  </>
                ) : null}
              </div>
            </div>
          </div>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
        className="flex items-center gap-2 border-t border-gray-100 pt-3"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="问问今天盘面、某个板块或个股…"
          /* text-base(16px)防止 iOS 聚焦时自动放大页面;sm+ 回到 14px */
          className="min-w-0 flex-1 rounded-full border border-gray-200 bg-white px-4 py-2.5 text-base text-slate-900 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-500/20 sm:text-sm"
        />
        <button
          type="submit"
          disabled={busy || input.trim().length < 2}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-600 text-white hover:bg-sky-700 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </form>
    </div>
  );
}
