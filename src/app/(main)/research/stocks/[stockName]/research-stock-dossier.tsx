"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { buildResearchDossier } from "@/lib/research-dossier";
import { dedupeResearchItems } from "@/lib/research-dedupe";
import type { ResearchSearchItem, ResearchSearchResult } from "@/lib/research-search";
import type { PersistedStockFact } from "@/lib/stock-facts";
import {
  DossierSidebar,
  EmptyDossier,
  EvidenceTimeline,
  HistoryLoader,
  PersistedFactLedger,
  SignalMap,
  StockDossierHero,
  VerificationChain,
} from "./research-stock-dossier-sections";

interface ResearchStockDossierProps {
  stockName: string;
  initialHotItems: ResearchSearchItem[];
  persistedFacts: PersistedStockFact[];
}

async function fetchHistory(query: string): Promise<ResearchSearchResult> {
  const res = await fetch(
    `/api/research/search?q=${encodeURIComponent(query)}&scope=history`,
    { cache: "no-store" },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
  return data;
}

export default function ResearchStockDossier({
  stockName,
  initialHotItems,
  persistedFacts,
}: ResearchStockDossierProps) {
  const [historyItems, setHistoryItems] = useState<ResearchSearchItem[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [error, setError] = useState("");

  const items = useMemo(() => {
    const byKey = new Map<string, ResearchSearchItem>();
    for (const item of [...initialHotItems, ...historyItems]) {
      byKey.set(`${item.source}:${item.id}`, item);
    }
    return dedupeResearchItems(Array.from(byKey.values()));
  }, [historyItems, initialHotItems]);

  const dossier = useMemo(() => buildResearchDossier(stockName, items), [items, stockName]);

  const loadHistory = useCallback(async () => {
    if (loadingHistory || historyLoaded) return;
    setLoadingHistory(true);
    setError("");
    try {
      const result = await fetchHistory(stockName);
      setHistoryItems(result.items);
      setHistoryLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "历史归档查询失败");
    } finally {
      setLoadingHistory(false);
    }
  }, [historyLoaded, loadingHistory, stockName]);

  return (
    <div className="mx-auto w-full max-w-7xl">
      <div className="mb-5">
        <Link
          href="/research"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 transition-colors hover:text-slate-950"
        >
          <ArrowLeft className="h-4 w-4" />
          返回智库
        </Link>
      </div>

      <StockDossierHero stockName={stockName} dossier={dossier} />
      <PersistedFactLedger facts={persistedFacts} />
      <HistoryLoader
        loadingHistory={loadingHistory}
        historyLoaded={historyLoaded}
        historyItemsCount={historyItems.length}
        error={error}
        onLoadHistory={loadHistory}
      />

      {items.length === 0 ? (
        <EmptyDossier stockName={stockName} />
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <main className="space-y-6">
            <SignalMap dossier={dossier} />
            <VerificationChain facts={dossier.facts} />
            <EvidenceTimeline items={items} />
          </main>
          <DossierSidebar dossier={dossier} />
        </div>
      )}
    </div>
  );
}
