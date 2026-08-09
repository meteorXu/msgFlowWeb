"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Sparkles, Type } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export default function ResearchChannelSummaryQuickEntry({ className }: { className?: string }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const channelId = query.trim();
    if (channelId.length < 8) {
      setError("请粘贴有效的 channelId");
      return;
    }
    router.push(`/summary?channelId=${encodeURIComponent(channelId)}`);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className={cn("rounded-lg border border-sky-200 bg-white/88 p-3 shadow-sm backdrop-blur", className)}
    >
      <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-sky-700">
        <Sparkles className="h-3.5 w-3.5" />
        Channel Summary
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 flex-1">
          <Type className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              if (error) setError("");
            }}
            placeholder="输入 channelId，例如 oc_xxx 或 频道 UUID"
            className="h-10 rounded-md border-slate-300 bg-white pl-10"
          />
        </div>
        <Button type="submit" className="h-10 rounded-md bg-sky-700 px-4 hover:bg-sky-800">
          打开今日总结
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
      {error ? <p className="mt-2 text-xs text-red-600">{error}</p> : null}
      <p className="mt-2 text-xs leading-5 text-slate-500">
        这里传入的是频道 `channelId`，支持 zhibojian 和智库频道。打开后会进入单频道的今日详细总结页。
      </p>
    </form>
  );
}
