"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { ShareableCardView } from "@/components/shareable-card-view";
import { PersonalDigestCard } from "@/components/personal-digest-card";
import type { PersonalDigest } from "@/lib/personal-digest";

export default function DigestPage() {
  const [data, setData] = useState<PersonalDigest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/digest/personal");
        if (!res.ok) throw new Error(res.status === 401 ? "请先登录后查看" : "简报生成失败");
        const d = (await res.json()) as PersonalDigest;
        if (!cancelled) setData(d);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "简报生成失败");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 md:max-w-3xl">
      <div className="mb-4 text-center">
        <h1 className="text-xl font-bold text-slate-900">我的贴身简报</h1>
        <p className="mt-1 text-sm text-slate-500">AI 只看你星标的频道,汇总当天(00:00 至今)的动态</p>
      </div>

      {loading && (
        <div className="flex flex-col items-center justify-center py-20 text-slate-400">
          <Loader2 className="h-8 w-8 animate-spin" />
          <p className="mt-3 text-sm">AI 正在为你梳理星标频道的动态…</p>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl border border-rose-100 bg-rose-50 p-5 text-center text-sm text-rose-600">{error}</div>
      )}

      {!loading && !error && data && (
        <>
          <ShareableCardView
            renderCard={({ cardId, desktop }) => <PersonalDigestCard data={data} cardId={cardId} desktop={desktop} />}
            shareFilename={`${data.date}-我的简报.png`}
            canShare={data.found}
          />
          {data.starredCount === 0 && (
            <div className="mt-4 flex items-center justify-center">
              <Link href="/zhibojian" className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700">
                去消息流给频道点星标
              </Link>
            </div>
          )}
        </>
      )}
    </div>
  );
}
