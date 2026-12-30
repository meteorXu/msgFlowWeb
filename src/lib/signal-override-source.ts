import { prisma } from "@/lib/db";
import {
  OVERRIDE_SOURCE_HASH_VERSION,
  buildOverrideSourceFingerprint,
} from "@/lib/override-source-fingerprint";
import { extractSuccessfulOcrFromJson } from "@/lib/text-normalize";
import { findAmbiguousStockMentions } from "@/lib/stock-names";
import {
  analyzeAmbiguousTargetOccurrences,
  PARSER_VERSION,
  type AmbiguousTargetOccurrence,
  type LedgerAction,
} from "@/lib/paper-trading";
import type { OverrideKind } from "@/lib/signal-actions";

/**
 * The raw text an override decision is judged against.
 *
 * A message keeps its identity after archiving: the live Message row may be
 * gone while MessageHistory still holds the same originalMessageId. Both read
 * paths must feed the paper desk identical text, otherwise a stored target
 * selection would point at offsets that no longer mean anything.
 */
export interface OverrideSourceSnapshot {
  /** Canonical logical id (Message.id / MessageHistory.originalMessageId). */
  messageId: string;
  channelId: string;
  channelName: string | null;
  kolNickname: string | null;
  /** content + every successfully OCR-ed image, joined by newline. */
  content: string;
  /** Stable fingerprint of the text and channel identity. */
  sourceHash: string;
  /** True when the text came from MessageHistory instead of a live Message. */
  fromHistory: boolean;
}

export { OVERRIDE_SOURCE_HASH_VERSION };

export function buildOverrideSourceHash(input: {
  /** Raw message text, without the OCR text appended. */
  content: string;
  ocrTexts: readonly string[];
  channelName: string | null;
  kolNickname: string | null;
}): string {
  return buildOverrideSourceFingerprint({ ...input, parserVersion: PARSER_VERSION });
}

/**
 * Load the canonical text for an override target.
 *
 * Returns null when neither table has the message: the caller answers 404
 * rather than inventing an empty body that would offer no candidates.
 */
export async function loadOverrideSource(
  messageId: string,
): Promise<OverrideSourceSnapshot | null> {
  const live = await prisma.message.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      channelId: true,
      content: true,
      channel: { select: { name: true, kolNickname: true } },
      imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
    },
  });
  if (live) {
    const ocrTexts = live.imagesList
      .map((image) => image.ocrText?.trim())
      .filter((text): text is string => Boolean(text));
    return assembleSnapshot({
      messageId: live.id,
      channelId: live.channelId,
      channelName: live.channel.name,
      kolNickname: live.channel.kolNickname,
      content: live.content,
      ocrTexts,
      fromHistory: false,
    });
  }

  const archived = await prisma.messageHistory.findUnique({
    where: { originalMessageId: messageId },
    select: {
      originalMessageId: true,
      channelId: true,
      channelName: true,
      content: true,
      imagesJson: true,
    },
  });
  if (!archived) return null;

  // The archive keeps the channel display name at crawl time but never the
  // KOL nickname, so the nickname-specific guards cannot fire for old rows.
  return assembleSnapshot({
    messageId: archived.originalMessageId,
    channelId: archived.channelId,
    channelName: archived.channelName,
    kolNickname: null,
    content: archived.content,
    ocrTexts: extractSuccessfulOcrFromJson(archived.imagesJson),
    fromHistory: true,
  });
}

function assembleSnapshot(input: {
  messageId: string;
  channelId: string;
  channelName: string | null;
  kolNickname: string | null;
  content: string;
  ocrTexts: string[];
  fromHistory: boolean;
}): OverrideSourceSnapshot {
  return {
    messageId: input.messageId,
    channelId: input.channelId,
    channelName: input.channelName,
    kolNickname: input.kolNickname,
    // Must match collectTradeLegs: content first, then successful OCR.
    content: [input.content, ...input.ocrTexts].filter(Boolean).join("\n"),
    sourceHash: buildOverrideSourceHash({
      content: input.content ?? "",
      ocrTexts: input.ocrTexts,
      channelName: input.channelName,
      kolNickname: input.kolNickname,
    }),
    fromHistory: input.fromHistory,
  };
}

export interface OverrideSourceCandidates {
  messageId: string;
  channelId: string;
  channelName: string | null;
  sourceHash: string;
  fromHistory: boolean;
  /** Only trade overrides can carry targets. */
  occurrences: AmbiguousTargetOccurrence[];
}

/**
 * Ambiguous short names that need an explicit admin choice for this kind.
 *
 * The occurrence list is recomputed on every read from the stored text, so a
 * rule change can never leave a stale dropdown behind.
 */
export function listOverrideSourceCandidates(
  snapshot: OverrideSourceSnapshot,
  kind: OverrideKind,
): OverrideSourceCandidates {
  const ledgerAction: LedgerAction = kind === "buy" || kind === "sell" ? kind : null;
  const occurrences = ledgerAction
    ? analyzeAmbiguousTargetOccurrences(
        snapshot.content,
        snapshot.channelName,
        snapshot.kolNickname,
        ledgerAction,
      )
    : [];
  return {
    messageId: snapshot.messageId,
    channelId: snapshot.channelId,
    channelName: snapshot.channelName,
    sourceHash: snapshot.sourceHash,
    fromHistory: snapshot.fromHistory,
    occurrences,
  };
}

/**
 * Sanity check used by tests and by the UI hint: the bare tokens the parser
 * considers ambiguous, independent of any ledger action.
 */
export function ambiguousTokensInSnapshot(snapshot: OverrideSourceSnapshot): string[] {
  return findAmbiguousStockMentions(snapshot.content).map((mention) => mention.hintText);
}
