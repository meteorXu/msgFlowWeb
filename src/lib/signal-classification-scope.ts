import type { Prisma } from "@prisma/client";

/**
 * Two scopes, deliberately different.
 *
 * `SIGNAL_CLASSIFICATION_CHANNEL_WHERE` answers "does this channel get a ledger
 * row at all". Every active, listed KOL channel is classified, including the
 * ones whose trades nobody wants: a channel with `signalsEnabled = false` still
 * needs its plan / review / research labels, and the ledger is the only place
 * those labels live. Narrowing this predicate would silently delete those tags.
 *
 * `SIGNAL_TRADING_CHANNEL_WHERE` answers "may this channel's buy/sell verdicts
 * become trades". It is the classification scope plus the operator switch, and
 * it gates the paper desk and the trading read path. Classification fan-out
 * stays on the wider scope so disabled channels still receive plan/review tags.
 *
 * Keeping one predicate for both purposes was wrong: it either dropped the
 * non-trade labels of a disabled channel or let its buy/sell verdicts through.
 */
export const SIGNAL_CLASSIFICATION_CHANNEL_WHERE = {
  isActive: true,
  isListed: true,
  category: null,
} satisfies Prisma.ChannelWhereInput;

export const SIGNAL_TRADING_CHANNEL_WHERE = {
  ...SIGNAL_CLASSIFICATION_CHANNEL_WHERE,
  signalsEnabled: true,
} satisfies Prisma.ChannelWhereInput;

export function isSignalClassificationChannel(channel: {
  isActive: boolean;
  isListed: boolean;
  category: string | null;
}): boolean {
  return channel.isActive && channel.isListed && channel.category === null;
}

/** A channel may contribute buy/sell signals to the ledger's trading consumers. */
export function isSignalTradingChannel(channel: {
  isActive: boolean;
  isListed: boolean;
  category: string | null;
  signalsEnabled: boolean;
}): boolean {
  return isSignalClassificationChannel(channel) && channel.signalsEnabled;
}
