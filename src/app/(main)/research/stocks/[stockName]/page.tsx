import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { searchResearchHot } from "@/lib/research-search";
import { persistStockFacts, readStockFacts } from "@/lib/stock-facts";
import ResearchStockDossier from "./research-stock-dossier";

export const dynamic = "force-dynamic";

export default async function ResearchStockPage({
  params,
}: {
  params: Promise<{ stockName: string }>;
}) {
  const session = await auth();
  if (!session?.user) {
    redirect(`/login?callbackUrl=${encodeURIComponent("/research")}`);
  }
  if (!session.user.isVip) {
    redirect("/research");
  }

  const { stockName: rawStockName } = await params;
  const stockName = decodeURIComponent(rawStockName).trim();
  if (stockName.length < 2) {
    redirect("/research");
  }

  const result = await searchResearchHot(stockName);
  await persistStockFacts(stockName, result.items);
  const persistedFacts = await readStockFacts(stockName);

  return (
    <ResearchStockDossier
      stockName={stockName}
      initialHotItems={result.items}
      persistedFacts={persistedFacts}
    />
  );
}
