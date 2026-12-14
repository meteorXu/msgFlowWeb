import type { Prisma } from "@prisma/client";

/**
 * The signal ledger and paper desk only consume regular KOL channels.
 *
 * Research and news channels are intentionally outside the trading-signal
 * scope. Keep this predicate in one place: ingest, worker recovery, corpus
 * scans and read paths must all agree, otherwise a news message can be
 * classified but never be safely removed from the derived paper state.
 */
export const SIGNAL_CLASSIFICATION_CHANNEL_WHERE = {
  isActive: true,
  isListed: true,
  category: null,
} satisfies Prisma.ChannelWhereInput;

export function isSignalClassificationChannel(channel: {
  isActive: boolean;
  isListed: boolean;
  category: string | null;
}): boolean {
  return channel.isActive && channel.isListed && channel.category === null;
}
