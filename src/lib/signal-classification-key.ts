const CHANNEL_RUN_PREFIX = "channel-context";

export interface ChannelClassificationRunIdentity {
  channelId: string;
  signalContextVersion: number;
  ruleVersion: string;
}

/**
 * Channel-scoped classification runs are immutable per context and rule
 * version. Keeping this key canonical prevents a resumed run from silently
 * borrowing another channel's checkpoints.
 */
export function buildChannelClassificationRunKey(
  identity: ChannelClassificationRunIdentity,
): string {
  const channelId = identity.channelId.trim();
  const ruleVersion = identity.ruleVersion.trim();
  if (!channelId || !ruleVersion) {
    throw new Error("channelId and ruleVersion are required for a channel classification run");
  }
  if (!Number.isSafeInteger(identity.signalContextVersion) || identity.signalContextVersion < 1) {
    throw new Error("signalContextVersion must be a positive safe integer");
  }
  return `${CHANNEL_RUN_PREFIX}:${channelId}:${identity.signalContextVersion}:${ruleVersion}`;
}

export function parseChannelClassificationRunKey(
  runKey: string,
): ChannelClassificationRunIdentity | null {
  const match = /^channel-context:([^:]+):([1-9]\d*):(.+)$/.exec(runKey.trim());
  if (!match) return null;
  const signalContextVersion = Number(match[2]);
  if (!Number.isSafeInteger(signalContextVersion)) return null;
  return {
    channelId: match[1]!,
    signalContextVersion,
    ruleVersion: match[3]!,
  };
}
