import { prisma } from "@/lib/db";
import { beijingDateLabel } from "@/lib/session-window";
import {
  analyzePaperActionIntents,
  chunkIdsForLedgerQuery,
  PARSER_VERSION,
} from "@/lib/paper-trading";
import { decidePaperEligibility } from "@/lib/paper-eligibility";
import {
  loadPaperDigestLayers,
  resolvePaperDigestCoverage,
} from "@/lib/paper-digest-eligibility";
import { isOverrideKind, type OverrideKind } from "@/lib/signal-overrides";
import { extractSuccessfulOcrFromJson } from "@/lib/text-normalize";
import {
  paperCandidateSubject,
  recordPaperSignalCandidates,
  type PaperCandidateAnalysisLike,
  type PaperCandidateSourceRow,
  type PaperSignalCandidateWriter,
} from "@/lib/paper-signal-candidates";

/**
 * 按日期范围回填规则买卖候选（#130）。
 *
 * 只读既有数据（SignalClassification / Message / MessageHistory / Channel /
 * SignalOverride / 盘中汇总），只写新表 PaperSignalCandidate，可重复执行：
 * 同一 (channelId, messageId, signalContextVersion) 幂等 upsert。
 *
 * 判定口径与模拟盘加载器完全一致：digest 覆盖按 signalAt（抓取锚点）解析，
 * eligibility 用 decidePaperEligibility，标的解析用 analyzePaperActionIntents。
 */

export interface BackfillPaperSignalCandidatesParams {
  /** 北京时间起始日 YYYY-MM-DD（含）。 */
  from: string;
  /** 北京时间结束日 YYYY-MM-DD（含）。 */
  to: string;
  channelIds?: readonly string[];
  /** 默认当前规则版本。 */
  ruleVersion?: string;
  /** true: 只统计不写库。 */
  dryRun?: boolean;
  db?: typeof prisma;
  writer?: PaperSignalCandidateWriter;
}

export interface BackfillPaperSignalCandidatesResult {
  ruleVersion: string;
  from: string;
  to: string;
  /** 分类账里命中窗口的买卖候选数。 */
  ledgerRows: number;
  /** 找到源消息的候选数。 */
  resolvedRows: number;
  /** 源消息已不存在（无法回填）的候选数。 */
  missingSourceRows: number;
  upserted: number;
  deduped: number;
  dryRun: boolean;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function beijingDayStart(date: string): Date {
  return new Date(`${date}T00:00:00.000+08:00`);
}

function beijingDayEnd(date: string): Date {
  return new Date(`${date}T23:59:59.999+08:00`);
}

export async function backfillPaperSignalCandidates(
  params: BackfillPaperSignalCandidatesParams,
): Promise<BackfillPaperSignalCandidatesResult> {
  const from = params.from.trim();
  const to = params.to.trim();
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
    throw new Error("from/to 必须是 YYYY-MM-DD 格式的北京时间日期");
  }
  if (from > to) throw new Error("from 不能晚于 to");

  const client = params.db ?? prisma;
  const ruleVersion = params.ruleVersion?.trim() || PARSER_VERSION;
  const channelFilter = (params.channelIds ?? []).filter((id) => id.trim().length > 0);

  const ledgerRows = await client.signalClassification.findMany({
    where: {
      ruleVersion,
      action: { in: ["buy", "sell"] },
      messageAt: { gte: beijingDayStart(from), lte: beijingDayEnd(to) },
      ...(channelFilter.length > 0 ? { channelId: { in: [...channelFilter] } } : {}),
    },
    select: {
      sourceTable: true,
      sourceId: true,
      messageId: true,
      originalMessageId: true,
      channelId: true,
      action: true,
      signalContextVersion: true,
    },
  });

  const result: BackfillPaperSignalCandidatesResult = {
    ruleVersion,
    from,
    to,
    ledgerRows: ledgerRows.length,
    resolvedRows: 0,
    missingSourceRows: 0,
    upserted: 0,
    deduped: 0,
    dryRun: params.dryRun === true,
  };
  if (ledgerRows.length === 0) return result;

  const liveIds = [...new Set(ledgerRows.filter((row) => row.sourceTable === "Message").map((row) => row.sourceId))];
  const historyIds = [...new Set(ledgerRows.filter((row) => row.sourceTable === "MessageHistory").map((row) => row.sourceId))];

  type LiveRow = {
    id: string;
    channelId: string;
    content: string;
    createdAt: Date;
    ingestedAt: Date | null;
    imagesList: { ocrText: string | null }[];
    channel: { name: string; kolNickname: string | null; signalsEnabled: boolean };
  };
  type HistoryRow = {
    id: string;
    originalMessageId: string;
    channelId: string;
    channelName: string;
    content: string;
    messageCreatedAt: Date;
    ingestedAt: Date | null;
    imagesJson: string | null;
  };

  const liveById = new Map<string, LiveRow>();
  for (const chunk of chunkIdsForLedgerQuery(liveIds)) {
    const rows = await client.message.findMany({
      where: { id: { in: chunk } },
      select: {
        id: true,
        channelId: true,
        content: true,
        createdAt: true,
        ingestedAt: true,
        imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
        channel: { select: { name: true, kolNickname: true, signalsEnabled: true } },
      },
    });
    for (const row of rows) liveById.set(row.id, row as LiveRow);
  }

  const historyById = new Map<string, HistoryRow>();
  for (const chunk of chunkIdsForLedgerQuery(historyIds)) {
    const rows = await client.messageHistory.findMany({
      where: { id: { in: chunk } },
      select: {
        id: true,
        originalMessageId: true,
        channelId: true,
        channelName: true,
        content: true,
        messageCreatedAt: true,
        ingestedAt: true,
        imagesJson: true,
      },
    });
    for (const row of rows) historyById.set(row.id, row as HistoryRow);
  }

  // 频道开关：历史行的 channelName 已随行携带，但 signalsEnabled / kolNickname 需要查表。
  const channelIds = [...new Set(ledgerRows.map((row) => row.channelId))];
  const channels = await client.channel.findMany({
    where: { id: { in: channelIds } },
    select: { id: true, name: true, kolNickname: true, signalsEnabled: true },
  });
  const channelById = new Map(channels.map((channel) => [channel.id, channel]));

  // 人工改判层（signal-overrides）。
  const logicalIds = [
    ...new Set(
      ledgerRows
        .map((row) => row.messageId ?? row.originalMessageId ?? row.sourceId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const overrideByMessageId = new Map<string, OverrideKind>();
  for (const chunk of chunkIdsForLedgerQuery(logicalIds)) {
    const rows = await client.signalOverride.findMany({
      where: { messageId: { in: chunk } },
      select: { messageId: true, kind: true },
    });
    for (const row of rows) {
      if (isOverrideKind(row.kind)) overrideByMessageId.set(row.messageId, row.kind);
    }
  }

  interface Prepared {
    row: PaperCandidateSourceRow;
    publishedDate: string | null;
    signalAt: Date | null;
  }

  const prepared: Prepared[] = [];
  for (const ledger of ledgerRows) {
    const action = ledger.action === "buy" || ledger.action === "sell" ? ledger.action : null;
    if (!action) continue;

    let content: string;
    let ocrTexts: string[];
    let publishedDate: string | null;
    let signalAt: Date | null;
    let channelName: string | null;
    let kolNickname: string | null;
    let logicalId: string;

    if (ledger.sourceTable === "Message") {
      const live = liveById.get(ledger.sourceId);
      if (!live) {
        result.missingSourceRows += 1;
        continue;
      }
      ocrTexts = live.imagesList
        .map((image) => image.ocrText?.trim())
        .filter((text): text is string => Boolean(text));
      content = live.content;
      publishedDate = beijingDateLabel(live.createdAt) || null;
      signalAt = live.ingestedAt ?? null;
      channelName = live.channel.name;
      kolNickname = live.channel.kolNickname;
      logicalId = live.id;
    } else {
      const history = historyById.get(ledger.sourceId);
      if (!history) {
        result.missingSourceRows += 1;
        continue;
      }
      ocrTexts = extractSuccessfulOcrFromJson(history.imagesJson);
      content = history.content;
      publishedDate = beijingDateLabel(history.messageCreatedAt) || null;
      signalAt = history.ingestedAt ?? null;
      const channel = channelById.get(history.channelId);
      channelName = channel?.name ?? history.channelName;
      kolNickname = channel?.kolNickname ?? null;
      logicalId = history.originalMessageId;
    }

    prepared.push({
      publishedDate,
      signalAt,
      row: {
        channelId: ledger.channelId,
        channelName,
        kolNickname,
        messageId: logicalId,
        sourceTable: ledger.sourceTable,
        sourceId: ledger.sourceId,
        signalContextVersion: ledger.signalContextVersion,
        ruleAction: action,
        publishedDate,
        signalAt,
        // 占位，稍后按 digest 覆盖填充。
        digestVerdict: "no_digest",
        eligibility: {
          executable: false,
          action: null,
          source: "rule_unconfirmed",
          reason: "rule_not_trade",
        },
        content: [content, ...ocrTexts].filter(Boolean).join("\n"),
      },
    });
  }

  result.resolvedRows = prepared.length;
  if (prepared.length === 0) return result;

  const digestLayers = await loadPaperDigestLayers({
    sessionDates: [
      ...new Set(
        prepared
          .map((item) => (item.signalAt ? beijingDateLabel(item.signalAt) : ""))
          .filter((date) => date.length > 0),
      ),
    ],
  });

  const rows: PaperCandidateSourceRow[] = prepared.map((item) => {
    const coverage = resolvePaperDigestCoverage({
      layers: digestLayers,
      channelId: item.row.channelId,
      channelName: item.row.channelName,
      publishedAt: item.signalAt,
      logicalId: item.row.messageId ?? item.row.sourceId,
    });
    const eligibility = decidePaperEligibility({
      signalsEnabled: channelById.get(item.row.channelId)?.signalsEnabled ?? true,
      ruleAction: item.row.ruleAction === "buy" || item.row.ruleAction === "sell" ? item.row.ruleAction : null,
      override: overrideByMessageId.get(item.row.messageId ?? item.row.sourceId) ?? null,
      digest: coverage.verdict,
      publishedDate: item.publishedDate,
    });
    return { ...item.row, digestVerdict: coverage.verdict, eligibility };
  });

  if (params.dryRun) {
    result.upserted = 0;
    return result;
  }

  const written = await recordPaperSignalCandidates({
    rows,
    resolveSubject: (row) => {
      const action = row.ruleAction === "buy" || row.ruleAction === "sell" ? row.ruleAction : null;
      if (!action) {
        return {
          subjectResolved: false,
          subjectCode: null,
          subjectName: null,
          subjectNote: "no_rule_action",
        };
      }
      const analysis = analyzePaperActionIntents(
        row.content ?? "",
        row.channelName ?? null,
        row.kolNickname ?? null,
        action,
      );
      return paperCandidateSubject(analysis as PaperCandidateAnalysisLike);
    },
    ruleVersion,
    ...(params.writer ? { db: params.writer } : {}),
  });

  result.upserted = written.upserted;
  result.deduped = written.deduped;
  return result;
}