import type { OverrideKind } from "@/lib/signal-actions";
import type { TradingAction } from "@/lib/trading-signal";

/**
 * Strict paper fills begin at this Beijing trading date; sessions that started
 * before it may keep legacy fills that predate digest confirmation. The date
 * itself is the cutoff: a message with no publication date can never be
 * grandfathered, so it is always rejected.
 */
export const PAPER_STRICT_CONFIRMATION_START_DATE = "2026-12-18";

export type PaperEligibilitySource =
  | "channel_disabled"
  | "manual_override"
  | "digest_confirmed"
  | "digest_rejected"
  | "rule_unconfirmed"
  | "legacy_unconfirmed";

export type PaperEligibility = {
  executable: boolean;
  action: TradingAction | null;
  source: PaperEligibilitySource;
  reason: string | null;
};

export type PaperDigestVerdict = "confirmed" | "noise" | "unreviewed" | "no_digest";

/**
 * The single final gate between "the message looks like a trade" and "the
 * paper desk may execute it". The layers, in order:
 *
 *   1. `Channel.signalsEnabled = false` is absolute. Not even a human buy/sell
 *      override can resurrect trading for a channel that was configured not to
 *      trade; the operator would otherwise flip an explicit product decision
 *      from an override UI (#53, #58 boundary).
 *   2. A human override. `buy`/`sell` confirm execution even when the rule
 *      layer saw nothing; every other kind vetoes a rule candidate.
 *   3. The intraday LLM digest. Only `confirmedIds` execute; `noiseIds`,
 *      unreviewed messages and a missing digest never produce new fills.
 *   4. The rule classification candidate.
 *
 * Legacy sessions that began before the strict cutoff keep their historical
 * rule-driven fills as `legacy_unconfirmed`, so replaying them does not wipe
 * P&L that was real at the time.
 */
export function decidePaperEligibility(params: {
  /** Absolute product gate; false rejects regardless of every other layer. */
  signalsEnabled?: boolean;
  /** Rule candidate action from SignalClassification (buy/sell/null). */
  ruleAction: TradingAction | null;
  /** Human override; the strongest signal layer below the channel gate. */
  override: OverrideKind | null | undefined;
  /** LLM digest verdict for the message, when a digest covers this session/channel. */
  digest: PaperDigestVerdict;
  /**
   * Publication date in Beijing time (YYYY-MM-DD); null when the source row
   * has no trustworthy date at all. Missing dates always reject.
   */
  publishedDate: string | null;
}): PaperEligibility {
  const { ruleAction, override, digest, publishedDate } = params;
  const signalsEnabled = params.signalsEnabled ?? true;

  if (!signalsEnabled) {
    return {
      executable: false,
      action: null,
      source: "channel_disabled",
      reason: "channel_signals_disabled",
    };
  }

  // A human buy/sell is authoritative; any other human decision vetoes the rule.
  if (override === "buy" || override === "sell") {
    return {
      executable: true,
      action: override,
      source: "manual_override",
      reason: "manual_override",
    };
  }
  if (override) {
    return {
      executable: false,
      action: null,
      source: "manual_override",
      reason: `manual_override_${override}`,
    };
  }

  // Without a rule buy/sell there is nothing to confirm in the first place.
  if (ruleAction !== "buy" && ruleAction !== "sell") {
    return {
      executable: false,
      action: null,
      source: "rule_unconfirmed",
      reason: "rule_not_trade",
    };
  }

  if (digest === "confirmed") {
    return {
      executable: true,
      action: ruleAction,
      source: "digest_confirmed",
      reason: "digest_confirmed",
    };
  }
  if (digest === "noise" || digest === "unreviewed") {
    return {
      executable: false,
      action: null,
      source: "digest_rejected",
      reason: digest === "noise" ? "digest_noise" : "digest_unreviewed",
    };
  }

  // No digest at all: only sessions that began before the strict cutoff may
  // retain legacy fills. New sessions never fill without confirmation, and a
  // row without any publication date can never claim the legacy exemption.
  if (
    publishedDate !== null &&
    publishedDate < PAPER_STRICT_CONFIRMATION_START_DATE
  ) {
    return {
      executable: true,
      action: ruleAction,
      source: "legacy_unconfirmed",
      reason: "legacy_unconfirmed",
    };
  }
  return {
    executable: false,
    action: null,
    source: "digest_rejected",
    reason: publishedDate === null ? "missing_published_date" : "digest_missing",
  };
}

export function paperDigestVerdict(params: {
  logicalId: string;
  record:
    | {
        confirmedIds: readonly string[];
        noiseIds: readonly string[];
      }
    | null
    | undefined;
}): PaperDigestVerdict {
  const { logicalId, record } = params;
  if (!record) return "no_digest";
  if (record.confirmedIds.includes(logicalId)) return "confirmed";
  if (record.noiseIds.includes(logicalId)) return "noise";
  return "unreviewed";
}
