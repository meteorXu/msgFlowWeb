import {
  listOverrideSourceCandidates,
  loadOverrideSource,
  type OverrideSourceCandidates,
  type OverrideSourceSnapshot,
} from "@/lib/signal-override-source";
import {
  serializeStoredOverrideTargets,
  type StoredOverrideTarget,
  type StoredOverrideTargets,
} from "@/lib/signal-overrides";
import { TRADE_OVERRIDE_KINDS, type OverrideKind } from "@/lib/signal-actions";

export type OverrideTargetsErrorCode =
  | "SOURCE_NOT_FOUND"
  | "SOURCE_MISMATCH"
  | "TARGETS_REQUIRED"
  | "TARGETS_INVALID";

export class OverrideTargetsError extends Error {
  constructor(
    public readonly code: OverrideTargetsErrorCode,
    message: string,
    /** Extra response fields (candidates when the client still must choose). */
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "OverrideTargetsError";
  }
}

/** One admin choice: which occurrence (by offsets) maps to which code. */
export interface OverrideTargetChoice {
  start: number;
  end: number;
  code: string;
}

/** Source reader; injectable so validation can be unit-tested without a DB. */
export type OverrideSourceLoader = (messageId: string) => Promise<OverrideSourceSnapshot | null>;

/** Load the canonical text plus the ambiguous occurrences for a kind. */
export async function getOverrideTargetCandidates(
  messageId: string,
  kind: OverrideKind,
  loadSource: OverrideSourceLoader = loadOverrideSource,
): Promise<OverrideSourceCandidates> {
  const snapshot = await loadSource(messageId);
  if (!snapshot) {
    throw new OverrideTargetsError("SOURCE_NOT_FOUND", `message ${messageId} does not exist`);
  }
  return listOverrideSourceCandidates(snapshot, kind);
}

/**
 * Resolve the admin's choices into a persisted record.
 *
 * Contract:
 *   - a non-trade kind carries no targets (any previous choice is cleared);
 *   - a trade kind with ambiguous occurrences must confirm every occurrence;
 *   - each choice must name an occurrence by its exact offsets, and the code
 *     must be one of the candidates offered for that occurrence;
 *   - duplicate, overlapping, or unknown offsets are rejected outright.
 *
 * Name, action and ratios are always taken from the server-side occurrence,
 * never from the request body, so a forged payload cannot label a stock.
 */
export async function resolveOverrideTargets(
  messageId: string,
  kind: OverrideKind,
  input: { sourceHash?: unknown; targets?: unknown } | null | undefined,
  loadSource: OverrideSourceLoader = loadOverrideSource,
): Promise<StoredOverrideTargets | null> {
  // Non-trade kinds carry no target at all (a previous selection is cleared),
  // so they must not require the source to still exist: clearing an override
  // after the message was purged has to keep working.
  if (!TRADE_OVERRIDE_KINDS.includes(kind)) return null;
  const candidates = await getOverrideTargetCandidates(messageId, kind, loadSource);

  const rawTargets = input?.targets;
  const sourceHash = typeof input?.sourceHash === "string" ? input.sourceHash : "";
  if (candidates.occurrences.length === 0) {
    // No ambiguity: an empty selection is the correct record, but a forged
    // payload that still names offsets must not be accepted silently.
    if (Array.isArray(rawTargets) && rawTargets.length > 0) {
      throw new OverrideTargetsError("TARGETS_INVALID", "no ambiguous target exists for this message");
    }
    return null;
  }

  if (sourceHash !== candidates.sourceHash) {
    throw new OverrideTargetsError(
      "SOURCE_MISMATCH",
      "source text changed; reload the message before confirming",
      { sourceHash: candidates.sourceHash },
    );
  }
  if (!Array.isArray(rawTargets) || rawTargets.length === 0) {
    throw new OverrideTargetsError(
      "TARGETS_REQUIRED",
      "this message mentions a short name shared by several stocks; choose one",
      {
        sourceHash: candidates.sourceHash,
        occurrences: candidates.occurrences.map(toOccurrencePayload),
      },
    );
  }

  const choices: OverrideTargetChoice[] = [];
  for (const raw of rawTargets) {
    if (!raw || typeof raw !== "object") {
      throw new OverrideTargetsError("TARGETS_INVALID", "malformed target");
    }
    const value = raw as Record<string, unknown>;
    if (
      typeof value.start !== "number" ||
      typeof value.end !== "number" ||
      typeof value.code !== "string" ||
      value.code.length === 0
    ) {
      throw new OverrideTargetsError("TARGETS_INVALID", "malformed target");
    }
    choices.push({ start: value.start, end: value.end, code: value.code });
  }

  const stored: StoredOverrideTarget[] = [];
  const chosenOccurrences = new Map<string, { end: number; start: number }>();
  const usedRanges = new Set<string>();
  for (const choice of choices) {
    const rangeKey = `${choice.start}|${choice.end}`;
    if (chosenOccurrences.has(rangeKey)) {
      throw new OverrideTargetsError("TARGETS_INVALID", "duplicate target");
    }
    const occurrence = candidates.occurrences.find(
      (item) => item.start === choice.start && item.end === choice.end,
    );
    if (!occurrence) {
      throw new OverrideTargetsError("TARGETS_INVALID", "target offsets do not match the message");
    }
    for (const other of chosenOccurrences.values()) {
      if (choice.start < other.end && other.start < choice.end) {
        throw new OverrideTargetsError("TARGETS_INVALID", "overlapping targets");
      }
    }
    chosenOccurrences.set(rangeKey, { start: occurrence.start, end: occurrence.end });
    usedRanges.add(rangeKey);
    const candidate = occurrence.candidates.find((item) => item.code === choice.code);
    if (!candidate) {
      throw new OverrideTargetsError("TARGETS_INVALID", "selected stock is not a candidate");
    }
    // Two occurrences may legitimately map to the same stock ("太极买一点，
    // 太极再加一点" both = 002368). Only the offsets must be unique.
    stored.push({
      start: occurrence.start,
      end: occurrence.end,
      hintText: occurrence.hintText,
      code: candidate.code,
      name: candidate.name,
      action: occurrence.action,
      ...(occurrence.quantityRatio != null ? { quantityRatio: occurrence.quantityRatio } : {}),
      ...(occurrence.atOpen ? { atOpen: true } : {}),
      ...(occurrence.limitPercentAbovePrevClose != null
        ? { limitPercentAbovePrevClose: occurrence.limitPercentAbovePrevClose }
        : {}),
      ...(occurrence.targetNotionalRatio != null
        ? { targetNotionalRatio: occurrence.targetNotionalRatio }
        : {}),
    });
  }

  const missing = candidates.occurrences.filter(
    (occurrence) => !usedRanges.has(`${occurrence.start}|${occurrence.end}`),
  );
  if (missing.length > 0) {
    throw new OverrideTargetsError(
      "TARGETS_REQUIRED",
      "every ambiguous short name must be confirmed",
      {
        sourceHash: candidates.sourceHash,
        occurrences: candidates.occurrences.map(toOccurrencePayload),
      },
    );
  }

  stored.sort((a, b) => a.start - b.start);
  return { sourceHash: candidates.sourceHash, targets: stored };
}

/**
 * Convenience for routes: resolve then serialize. Returns the JSON string to
 * persist (null clears whatever was stored).
 */
export async function resolveOverrideTargetsJson(
  messageId: string,
  kind: OverrideKind,
  input: { sourceHash?: unknown; targets?: unknown } | null | undefined,
  loadSource: OverrideSourceLoader = loadOverrideSource,
): Promise<string | null> {
  const resolved = await resolveOverrideTargets(messageId, kind, input, loadSource);
  return serializeStoredOverrideTargets(resolved);
}

/** HTTP status for a service error; 400/404/409 are all client-visible. */
export function overrideTargetsHttpStatus(error: OverrideTargetsError): number {
  switch (error.code) {
    case "SOURCE_NOT_FOUND":
      return 404;
    case "SOURCE_MISMATCH":
      return 409;
    default:
      return 400;
  }
}

export function toOccurrencePayload(occurrence: OverrideSourceCandidates["occurrences"][number]) {
  return {
    start: occurrence.start,
    end: occurrence.end,
    hintText: occurrence.hintText,
    action: occurrence.action,
    candidates: occurrence.candidates,
    ...(occurrence.quantityRatio != null ? { quantityRatio: occurrence.quantityRatio } : {}),
  };
}
