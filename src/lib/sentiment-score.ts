/**
 * The temperature of the day.
 *
 * The score is the temperature of the market (a quant service that weighs
 * the breadth, the limit ups and the seal rate) refined by the structure that
 * the official service publishes: how many of yesterday's boards went on
 * (the promotion rate), how many of the boards that were touched stayed
 * sealed (the seal rate), how high the ladder went and how many stocks
 * advanced.
 *
 * The base stays the temperature so the series of the days stays comparable
 * (the recap shows the last six days); the factors are a bounded correction
 * on top of it, and every factor is shown, because a score nobody can
 * explain is a score nobody can trust.
 */
export interface SentimentInputs {
  /** The temperature of the market (0-100). */
  temperature: number | null;
  /** The share of the stocks that advanced (0-1). */
  advanceRatio: number | null;
  /** The seal rate of the limit ups (0-1). */
  sealRate: number | null;
  /** The promotion rate of the boards (0-1). */
  promotionRate: number | null;
  /** The height of the highest board. */
  maxBoardHeight: number | null;
}

export interface SentimentFactor {
  /** The name of the factor. */
  label: string;
  /** The points it moved the score. */
  points: number;
  /** The value behind it, for the reader. */
  detail: string;
}

export interface SentimentScore {
  /** 0-100. */
  score: number;
  /** The base the correction sits on. */
  base: number;
  factors: SentimentFactor[];
}

/**
 * What "normal" looks like, and how much a deviation from it counts.
 *
 * The priors are the ordinary state of the A share market: about a third of
 * the boards go on, about three of five boards that are touched stay sealed,
 * the ladder normally reaches four boards and the market advances half of
 * its stocks.
 */
const FACTORS = [
  {
    key: "promotion" as const,
    label: "连板晋级",
    center: 0.35,
    scale: 20,
    max: 5,
    format: (value: number) => `${(value * 100).toFixed(0)}%`,
  },
  {
    key: "seal" as const,
    label: "封板率",
    center: 0.6,
    scale: 10,
    max: 3,
    format: (value: number) => `${(value * 100).toFixed(0)}%`,
  },
  {
    key: "height" as const,
    label: "最高连板",
    center: 4,
    scale: 1,
    max: 4,
    format: (value: number) => `${value}板`,
  },
  {
    key: "advance" as const,
    label: "上涨占比",
    center: 0.5,
    scale: 6,
    max: 3,
    format: (value: number) => `${(value * 100).toFixed(1)}%`,
  },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function computeSentimentScore(inputs: SentimentInputs): SentimentScore {
  const base =
    inputs.temperature !== null && Number.isFinite(inputs.temperature)
      ? clamp(inputs.temperature, 0, 100)
      : 50;

  const values: Record<string, number | null> = {
    promotion: inputs.promotionRate,
    seal: inputs.sealRate,
    height: inputs.maxBoardHeight,
    advance: inputs.advanceRatio,
  };

  const factors: SentimentFactor[] = [];
  let total = 0;
  for (const factor of FACTORS) {
    const value = values[factor.key];
    if (value === null || value === undefined || !Number.isFinite(value)) continue;
    const raw = (value - factor.center) * factor.scale;
    const points = clamp(raw, -factor.max, factor.max);
    total += points;
    factors.push({
      label: factor.label,
      points: Math.round(points * 10) / 10,
      detail: factor.format(value),
    });
  }

  return {
    score: clamp(Math.round(base + total), 0, 100),
    base: Math.round(base),
    factors,
  };
}
