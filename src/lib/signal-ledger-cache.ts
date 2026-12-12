import { createHash } from "node:crypto";
import {
  resolveReadySignalLedgerVersion,
  resolveSignalContextVersions,
  resolveSignalLedgerWatermark,
  type ReadySignalLedgerVersion,
} from "@/lib/signal-ledger-read";
import { overrideVersionStamp } from "@/lib/signal-overrides";

export interface SignalLedgerCacheIdentity {
  channelIds: string[] | null;
  start: Date;
  end: Date;
  readyVersion: ReadySignalLedgerVersion;
  contextVersions: ReadonlyArray<{ channelId: string; signalContextVersion: number }>;
  overrideStamp: string;
  ledgerDecidedAtMax: Date | null;
  actions: readonly string[];
  perChannelLimit: number;
  maxCandidates: number;
  isToday: boolean;
}

function stableHash(value: string): string {
  return createHash("sha256").update(value).digest("base64url").slice(0, 24);
}

export function stableChannelIds(channelIds: readonly string[] | null): string[] | null {
  if (channelIds === null) return null;
  return [...new Set(channelIds)].sort((a, b) => a.localeCompare(b));
}

/**
 * Resolve every input that can change a ledger-derived payload from inside one
 * request, outside the shared cache loader. The loader must only ever see the
 * already-scoped channelIds; it must never call getVisibleChannelIds itself, or
 * one user scope can be served to another.
 */
export async function resolveSignalLedgerCacheIdentity(input: {
  channelIds: string[] | null;
  start: Date;
  end: Date;
  actions: readonly string[];
  perChannelLimit: number;
  maxCandidates: number;
  isToday: boolean;
}): Promise<{ identity: SignalLedgerCacheIdentity; readyVersion: ReadySignalLedgerVersion }> {
  const channelIds = stableChannelIds(input.channelIds);
  const [readyVersion, overrideStamp, contextVersions, watermark] = await Promise.all([
    resolveReadySignalLedgerVersion(),
    overrideVersionStamp(),
    resolveSignalContextVersions(channelIds),
    resolveSignalLedgerWatermark({ start: input.start, end: input.end, channelIds }),
  ]);
  const identity: SignalLedgerCacheIdentity = {
    channelIds,
    start: input.start,
    end: input.end,
    readyVersion,
    contextVersions,
    overrideStamp,
    ledgerDecidedAtMax: watermark.decidedAtMax,
    actions: input.actions,
    perChannelLimit: input.perChannelLimit,
    maxCandidates: input.maxCandidates,
    isToday: input.isToday,
  };
  return { identity, readyVersion };
}

/**
 * Encode the complete identity that can change a ledger-derived payload.
 * `null` means unrestricted, while `[]` means "authenticated but no access";
 * those states must never share a cache entry.
 */
export function buildSignalLedgerCacheKey(
  kind: "intraday" | "plans",
  identity: SignalLedgerCacheIdentity,
): string {
  const channels = stableChannelIds(identity.channelIds);
  const payload = {
    kind,
    channels,
    scope: channels === null ? "all" : channels.length === 0 ? "none" : "scoped",
    start: identity.start.toISOString(),
    end: identity.end.toISOString(),
    ruleVersion: identity.readyVersion.ruleVersion,
    ready: identity.readyVersion.ready,
    current: identity.readyVersion.current,
    activeChannelCount: identity.readyVersion.activeChannelCount,
    completedChannelCount: identity.readyVersion.completedChannelCount,
    contextVersions: [...identity.contextVersions]
      .map((row) => ({ ...row }))
      .sort((a, b) => a.channelId.localeCompare(b.channelId)),
    overrideStamp: identity.overrideStamp,
    ledgerDecidedAtMax: identity.ledgerDecidedAtMax?.toISOString() ?? null,
    actions: [...new Set(identity.actions)].sort(),
    perChannelLimit: identity.perChannelLimit,
    maxCandidates: identity.maxCandidates,
    isToday: identity.isToday,
  };
  return `signal:${kind}:${stableHash(JSON.stringify(payload))}`;
}

export interface MovedMessageLike {
  override?: string;
  kind?: string;
}

/**
 * Human override moves are audit data and must stay admin-only. Rule-generated
 * moves (`override` absent, `kind` present) are normal classification output and
 * remain visible to every user allowed to read the scope.
 */
export function cropMovedMessagesForRole<T extends MovedMessageLike>(
  messages: readonly T[] | undefined,
  isAdmin: boolean,
): T[] | undefined {
  if (!messages || messages.length === 0) return undefined;
  if (isAdmin) return [...messages];
  const visible = messages.filter((message) => !message.override);
  return visible.length > 0 ? visible : undefined;
}
