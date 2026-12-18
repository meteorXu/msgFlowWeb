import { prisma } from "@/lib/db";
import { beijingDateLabel } from "@/lib/session-window";
import { CHANNEL_KEY_PREFIX } from "@/lib/channel-digest-keys";
import {
  paperDigestVerdict,
  type PaperDigestVerdict,
} from "@/lib/paper-eligibility";

/**
 * The digest record as the paper layer needs it: the confirmed/noise verdicts
 * plus a stable channel identity. Channel names change; ids do not. Records
 * written before this field existed carry a null channelId and may only be
 * matched by name (the exact fallback the archive used to rely on).
 */
export interface PaperChannelDigestRecord {
  channelId: string | null;
  channel: string;
  sessionDate?: string | null;
  confirmedIds: readonly string[];
  noiseIds: readonly string[];
}

export interface PaperDigestLayers {
  /** Live per-channel records keyed by channel id, with a name index for legacy rows. */
  liveByChannelId: Map<string, PaperChannelDigestRecord>;
  liveByName: Map<string, PaperChannelDigestRecord>;
  /** Archived records: sessionDate -> (channelId -> record), plus a name index. */
  archived: Map<
    string,
    {
      byChannelId: Map<string, PaperChannelDigestRecord>;
      byName: Map<string, PaperChannelDigestRecord>;
    }
  >;
}

export interface PaperDigestCoverage {
  verdict: PaperDigestVerdict;
  sessionDate: string;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/**
 * Accept only records with the exact shape the writer produces. A malformed
 * JSON blob must never be read as "everything unreviewed": that would silently
 * flip confirmed fills to rejected, so the row is ignored instead.
 */
export function parsePaperDigestRecord(
  value: unknown,
): PaperChannelDigestRecord | null {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (parsed === null || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.channel !== "string" || record.channel.length === 0) return null;
  if (!isStringArray(record.confirmedIds)) return null;
  if (!isStringArray(record.noiseIds)) return null;
  const channelId =
    typeof record.channelId === "string" && record.channelId.length > 0
      ? record.channelId
      : null;
  const sessionDate =
    typeof record.sessionDate === "string" && record.sessionDate.length > 0
      ? record.sessionDate
      : null;
  return {
    channelId,
    channel: record.channel,
    sessionDate,
    confirmedIds: record.confirmedIds,
    noiseIds: record.noiseIds,
  };
}

function indexArchived(
  layers: PaperDigestLayers,
  sessionDate: string,
): {
  byChannelId: Map<string, PaperChannelDigestRecord>;
  byName: Map<string, PaperChannelDigestRecord>;
} {
  let layer = layers.archived.get(sessionDate);
  if (!layer) {
    layer = { byChannelId: new Map(), byName: new Map() };
    layers.archived.set(sessionDate, layer);
  }
  return layer;
}

/**
 * Load every per-channel intraday digest once per paper replay.
 *
 * Live rows are matched by the stable channel id; archived rows keep a
 * name-based index solely for records written before channelId existed. The
 * live snapshot and the archive are read in parallel - they are independent.
 */
export async function loadPaperDigestLayers(params: {
  sessionDates: readonly string[];
}): Promise<PaperDigestLayers> {
  const layers: PaperDigestLayers = {
    liveByChannelId: new Map(),
    liveByName: new Map(),
    archived: new Map(),
  };
  if (params.sessionDates.length === 0) return layers;

  const prefix = `${CHANNEL_KEY_PREFIX}:intraday:`;
  const [rows, archives] = await Promise.all([
    prisma.systemSettings.findMany({
      where: { key: { startsWith: prefix } },
      select: { value: true },
    }),
    prisma.channelSessionArchive.findMany({
      where: {
        kind: "intraday",
        tradingDate: { in: [...params.sessionDates] },
      },
      select: { tradingDate: true, payload: true },
    }),
  ]);

  for (const row of rows) {
    const record = parsePaperDigestRecord(row.value);
    if (!record) continue;
    layers.liveByName.set(record.channel, record);
    if (record.channelId) layers.liveByChannelId.set(record.channelId, record);
  }

  for (const archive of archives) {
    let payload: unknown;
    try {
      payload = JSON.parse(archive.payload);
    } catch {
      continue;
    }
    if (payload === null || typeof payload !== "object") continue;
    const digest = (payload as Record<string, unknown>).digest;
    if (digest === null || typeof digest !== "object") continue;
    const channels = (digest as Record<string, unknown>).channels;
    if (channels === null || typeof channels !== "object") continue;
    const layer = indexArchived(layers, archive.tradingDate);
    for (const value of Object.values(channels)) {
      const record = parsePaperDigestRecord(value);
      if (!record) continue;
      layer.byName.set(record.channel, record);
      if (record.channelId) layer.byChannelId.set(record.channelId, record);
    }
  }
  return layers;
}

/**
 * Resolve the digest verdict for one source row.
 *
 * Identity order: live record by channelId, then archived record of the exact
 * same session by channelId, and only for legacy rows without a channelId a
 * name match. Live records only count for their own sessionDate - an old
 * record must never veto or confirm a message of a newer session.
 */
export function resolvePaperDigestCoverage(params: {
  layers: PaperDigestLayers;
  channelId: string;
  channelName: string | null | undefined;
  publishedAt: Date | null;
  logicalId: string;
}): PaperDigestCoverage {
  const sessionDate = params.publishedAt ? beijingDateLabel(params.publishedAt) : "";
  if (!sessionDate) return { verdict: "no_digest", sessionDate };

  const liveById = params.layers.liveByChannelId.get(params.channelId);
  if (liveById && liveById.sessionDate === sessionDate) {
    return {
      verdict: paperDigestVerdict({ logicalId: params.logicalId, record: liveById }),
      sessionDate,
    };
  }

  const archivedLayer = params.layers.archived.get(sessionDate);
  const archivedById = archivedLayer?.byChannelId.get(params.channelId);
  if (archivedById) {
    return {
      verdict: paperDigestVerdict({ logicalId: params.logicalId, record: archivedById }),
      sessionDate,
    };
  }

  // Legacy rows (written before channelId existed) are the only ones allowed
  // to match by name, and only within their own session.
  const byNameLive = params.layers.liveByName.get(params.channelName ?? "");
  const byNameArchived = params.channelName
    ? archivedLayer?.byName.get(params.channelName)
    : undefined;
  const legacy =
    byNameLive && byNameLive.channelId === null && byNameLive.sessionDate === sessionDate
      ? byNameLive
      : byNameArchived && byNameArchived.channelId === null
        ? byNameArchived
        : null;
  if (legacy) {
    return {
      verdict: paperDigestVerdict({ logicalId: params.logicalId, record: legacy }),
      sessionDate,
    };
  }

  return { verdict: "no_digest", sessionDate };
}
