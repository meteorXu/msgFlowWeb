import { prisma } from "@/lib/db";

export class SignalOverrideTargetError extends Error {
  constructor(
    public readonly code: "NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "SignalOverrideTargetError";
  }
}

export interface SignalOverrideTarget {
  /** Canonical logical message id used by SignalClassification/PaperSignal. */
  messageId: string;
  channelId: string;
  /**
   * Trusted ingest anchor of the resolved source row. The paper replay uses
   * it as the bounded suffix boundary (`affectedFrom`); null means the row
   * never recorded a crawl instant, so the caller must request a full
   * rebuild instead of inventing a timestamp.
   */
  ingestedAt: Date | null;
  /** The input happened to be a MessageHistory primary key. */
  inputWasHistoryRow: boolean;
  /** A stale bare history-id override was removed while canonicalizing. */
  removedStaleOverride: boolean;
}

type ResolverDb = {
  message: {
    findUnique(args: {
      where: { id: string };
      select: { id: true; channelId: true; ingestedAt: true };
    }): Promise<{ id: string; channelId: string; ingestedAt: Date | null } | null>;
  };
  messageHistory: {
    findUnique(args: {
      where: { id: string } | { originalMessageId: string };
      select: { id: true; originalMessageId: true; channelId: true; ingestedAt: true };
    }): Promise<{
      id: string;
      originalMessageId: string;
      channelId: string;
      ingestedAt: Date | null;
    } | null>;
  };
  signalOverride: {
    deleteMany(args: { where: { messageId: string } }): Promise<{ count: number }>;
  };
};

/**
 * Resolve every override input to the logical Message id used by the ledger.
 *
 * Ordering matters:
 *   1. a live Message id is already canonical;
 *   2. a MessageHistory primary key maps to its originalMessageId;
 *   3. an original id whose Message was archived is still canonical.
 *
 * The third lookup is what makes an archived message addressable after the
 * Message row has been deleted. It deliberately comes after the live lookup,
 * so a reused history row can never shadow a live message.
 */
export async function resolveSignalOverrideTarget(
  inputMessageId: string,
  db: ResolverDb = prisma,
): Promise<SignalOverrideTarget> {
  const messageId = inputMessageId.trim();
  if (!messageId) {
    throw new SignalOverrideTargetError("NOT_FOUND", "messageId is required");
  }

  const live = await db.message.findUnique({
    where: { id: messageId },
    select: { id: true, channelId: true, ingestedAt: true },
  });
  if (live) {
    return {
      messageId: live.id,
      channelId: live.channelId,
      ingestedAt: live.ingestedAt ?? null,
      inputWasHistoryRow: false,
      removedStaleOverride: false,
    };
  }

  const historyById = await db.messageHistory.findUnique({
    where: { id: messageId },
    select: { id: true, originalMessageId: true, channelId: true, ingestedAt: true },
  });
  if (historyById) {
    const removedStaleOverride = await removeBareHistoryOverride(db, messageId);
    return {
      messageId: historyById.originalMessageId,
      channelId: historyById.channelId,
      ingestedAt: historyById.ingestedAt ?? null,
      inputWasHistoryRow: true,
      removedStaleOverride,
    };
  }

  const historyByOriginalId = await db.messageHistory.findUnique({
    where: { originalMessageId: messageId },
    select: { id: true, originalMessageId: true, channelId: true, ingestedAt: true },
  });
  if (historyByOriginalId) {
    return {
      messageId: historyByOriginalId.originalMessageId,
      channelId: historyByOriginalId.channelId,
      ingestedAt: historyByOriginalId.ingestedAt ?? null,
      inputWasHistoryRow: false,
      removedStaleOverride: false,
    };
  }

  throw new SignalOverrideTargetError("NOT_FOUND", `message ${messageId} does not exist`);
}

async function removeBareHistoryOverride(
  db: ResolverDb,
  historyRowId: string,
): Promise<boolean> {
  const removed = await db.signalOverride.deleteMany({
    where: { messageId: historyRowId },
  });
  return removed.count > 0;
}
