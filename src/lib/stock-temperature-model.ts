import type { PreviousLimitUpStats, PreviousLimitUpStock, SinaStock } from "./stock-temperature-types";

function isST(name: string): boolean {
  const normalized = name.toUpperCase();
  return normalized.includes("ST") || name.includes("退");
}

function stockCode(stock: SinaStock): string {
  return String(stock.code || stock.symbol || "").replace(/^(sh|sz|bj)/i, "");
}

function priceLimitPercent(stock: SinaStock): number {
  const code = stockCode(stock);
  const st = isST(stock.name);

  if (/^(43|83|87|92)/.test(code)) return 30;
  if (/^(688|689|300|301|302)/.test(code)) return 20;
  return st ? 5 : 10;
}

function isLimitMove(stock: SinaStock, direction: "up" | "down"): boolean {
  const pct = Number(stock.changepercent);
  if (!Number.isFinite(pct)) return false;
  const limit = priceLimitPercent(stock);
  const tolerance = limit <= 5 ? 0.15 : 0.25;
  return direction === "up" ? pct >= limit - tolerance : pct <= -limit + tolerance;
}

function touchedLimitUp(stock: SinaStock): boolean {
  const high = Number(stock.high);
  const settlement = Number(stock.settlement);
  if (!Number.isFinite(high) || !Number.isFinite(settlement) || settlement <= 0) return false;
  const limit = priceLimitPercent(stock);
  const target = settlement * (1 + limit / 100);
  const tolerance = limit <= 5 ? 0.0015 : 0.0025;
  return high >= target * (1 - tolerance);
}

function score01(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  if (max <= min) return 0;
  return Math.max(0, Math.min(1, (value - min) / (max - min)));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function buildPreviousLimitUpStats(
  stocks: SinaStock[],
  previousLimitUps: PreviousLimitUpStock[],
): PreviousLimitUpStats {
  const byCode = new Map(stocks.map((stock) => [stockCode(stock), stock]));
  const matched = previousLimitUps
    .map((stock) => byCode.get(stock.code))
    .filter((stock): stock is SinaStock => Boolean(stock));

  if (matched.length === 0) {
    return {
      count: previousLimitUps.length,
      available: false,
      averageChangePercent: null,
      redCount: 0,
      greenCount: 0,
      limitUpAgain: 0,
    };
  }

  const changes = matched
    .map((stock) => Number(stock.changepercent))
    .filter((pct) => Number.isFinite(pct));
  const averageChangePercent = changes.length
    ? round1(changes.reduce((sum, pct) => sum + pct, 0) / changes.length)
    : null;

  return {
    count: matched.length,
    available: true,
    averageChangePercent,
    redCount: changes.filter((pct) => pct > 0).length,
    greenCount: changes.filter((pct) => pct < 0).length,
    limitUpAgain: matched.filter((stock) => isLimitMove(stock, "up")).length,
  };
}

export function classifyBuckets(stocks: SinaStock[], previousLimitUps: PreviousLimitUpStock[] = []) {
  const buckets = {
    ge20: 0, ge15: 0, ge10: 0, ge5: 0, gt0: 0, eq0: 0,
    lt0: 0, leNeg5: 0, leNeg10: 0, leNeg15: 0, leNeg20: 0,
  };
  let upCount = 0, downCount = 0, flatCount = 0;
  let limitUp = 0, limitDown = 0, limitUpNonST = 0, limitDownNonST = 0;
  let touchedLimitUpCount = 0, failedLimitUpCount = 0;
  const changes: number[] = [];
  const limitUpStocks: PreviousLimitUpStock[] = [];

  for (const stock of stocks) {
    const pct = Number(stock.changepercent);
    if (!Number.isFinite(pct)) continue;
    const st = isST(stock.name);
    changes.push(pct);

    if (pct > 0) upCount++;
    else if (pct < 0) downCount++;
    else flatCount++;

    if (pct >= 20) buckets.ge20++;
    if (pct >= 15) buckets.ge15++;
    if (pct >= 10) buckets.ge10++;
    if (pct >= 5) buckets.ge5++;
    if (pct > 0) buckets.gt0++;
    if (pct === 0) buckets.eq0++;
    if (pct < 0) buckets.lt0++;
    if (pct <= -5) buckets.leNeg5++;
    if (pct <= -10) buckets.leNeg10++;
    if (pct <= -15) buckets.leNeg15++;
    if (pct <= -20) buckets.leNeg20++;

    const upLimit = isLimitMove(stock, "up");
    if (touchedLimitUp(stock)) touchedLimitUpCount++;

    if (upLimit) {
      limitUp++;
      if (!st) limitUpNonST++;
      limitUpStocks.push({
        symbol: stock.symbol,
        code: stockCode(stock),
        name: stock.name,
        changepercent: Number(stock.changepercent) || 0,
      });
    } else if (touchedLimitUp(stock)) {
      failedLimitUpCount++;
    }
    if (isLimitMove(stock, "down")) {
      limitDown++;
      if (!st) limitDownNonST++;
    }
  }

  const total = upCount + downCount + flatCount;
  const upRatio = total > 0 ? upCount / total : 0.5;
  const changePercent = total > 0 ? round1(((upCount - downCount) / total) * 100) : 0;
  const marketMedian = median(changes);
  const averageChangePercent = average(changes);
  const strongUpCount = buckets.ge5;
  const strongDownCount = buckets.leNeg5;
  const strongBalance = total > 0 ? (strongUpCount - strongDownCount) / total : 0;
  const boardAttempts = limitUpNonST + failedLimitUpCount;
  const sealRate = boardAttempts > 0 ? round1((limitUpNonST / boardAttempts) * 100) : null;
  const failRate = boardAttempts > 0 ? round1((failedLimitUpCount / boardAttempts) * 100) : null;
  const previousLimitUp = buildPreviousLimitUpStats(stocks, previousLimitUps);
  const breadthScore = score01(upRatio, 0.25, 0.65);
  const medianScore = marketMedian === null ? 0.5 : score01(marketMedian, -2.5, 2.5);
  const averageScore = averageChangePercent === null ? 0.5 : score01(averageChangePercent, -2, 2);
  const strongSpreadScore = score01(strongBalance, -0.08, 0.08);
  const downsidePressureScore = 1 - score01(limitDownNonST, 0, 60);
  const shortTermScore = round1(
    (
      score01(limitUpNonST, 5, 100) * 0.35 +
      (sealRate === null ? 0.5 : score01(sealRate, 40, 85)) * 0.35 +
      (failRate === null ? 0.5 : (1 - score01(failRate, 15, 55))) * 0.2 +
      (1 - score01(limitDownNonST, 0, 60)) * 0.1
    ) * 100,
  );
  const components = [
    { score: breadthScore, weight: 34 },
    { score: medianScore, weight: 30 },
    { score: averageScore, weight: 12 },
    { score: strongSpreadScore, weight: 12 },
    { score: downsidePressureScore, weight: 8 },
    { score: shortTermScore / 100, weight: 4 },
  ];
  if (previousLimitUp.available && previousLimitUp.averageChangePercent !== null) {
    components.push({ score: score01(previousLimitUp.averageChangePercent, -5, 5), weight: 4 });
  }
  const totalWeight = components.reduce((sum, item) => sum + item.weight, 0);
  const temperature = round1(
    components.reduce((sum, item) => sum + item.score * item.weight, 0) / totalWeight * 100,
  );

  return {
    upCount, downCount, flatCount, temperature, changePercent,
    marketMedian: marketMedian === null ? null : round1(marketMedian),
    averageChangePercent: averageChangePercent === null ? null : round1(averageChangePercent),
    strongUpCount,
    strongDownCount,
    shortTermScore,
    limitUp, limitUpNonST, limitDown, limitDownNonST,
    touchedLimitUp: touchedLimitUpCount,
    failedLimitUp: failedLimitUpCount,
    sealRate,
    failRate,
    previousLimitUp,
    limitUpStocks,
    buckets,
  };
}
