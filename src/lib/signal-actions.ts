import type { TradingAction } from '@/lib/trading-signal';

export type OverrideKind =
  | "plan"
  | "review"
  | "buy"
  | "sell"
  | "watch"
  | "position"
  | "board"
  | "research"
  | "experience"
  | "noise";

export const OVERRIDE_KINDS: OverrideKind[] = [
  "plan",
  "review",
  "buy",
  "sell",
  "watch",
  "position",
  "board",
  "research",
  "experience",
  "noise",
];

export const TRADE_OVERRIDE_KINDS: OverrideKind[] = ["buy", "sell"];

export const OVERRIDE_KIND_LABELS: Record<OverrideKind, string> = {
  plan: "盘前计划",
  review: "复盘",
  buy: "买入",
  sell: "卖出",
  watch: "关注",
  position: "仓位",
  board: "板块异动",
  research: "研报",
  experience: "个人经验",
  noise: "噪音",
};

export function isOverrideKind(value: unknown): value is OverrideKind {
  return typeof value === "string" && (OVERRIDE_KINDS as string[]).includes(value);
}

export function resolveFinalSignalAction(
  ruleAction: TradingAction | null | undefined,
  override: OverrideKind | null | undefined,
): TradingAction | null {
  if (!override) return ruleAction ?? null;
  if (
    override === "buy" ||
    override === "sell" ||
    override === "plan" ||
    override === "review"
  ) {
    return override;
  }
  return null;
}

/**
 * The channel feed renders all nine categories, so it keeps the override
 * verbatim; only "noise" removes the badge. This is deliberately a different
 * projection from resolveFinalSignalAction (which answers "is this a trade?"),
 * but both read the same two inputs, so a message can never carry a buy badge
 * while /intraday omits it.
 */
export function resolveFeedSignalAction(
  ruleAction: TradingAction | null | undefined,
  override: OverrideKind | null | undefined,
): TradingAction | null {
  if (!override) return ruleAction ?? null;
  return override === "noise" ? null : override;
}

export function isExecutableSignalAction(
  action: TradingAction | null | undefined,
): action is "buy" | "sell" {
  return action === "buy" || action === "sell";
}
