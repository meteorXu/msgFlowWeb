import { prisma } from "@/lib/db";
import { parsePaperHoldingsStatement } from "@/lib/paper-holdings-statement";
import {
  reconcileHoldingsStatement,
  resolveHoldingsReconcilePolicy,
  type DeskPositionInput,
  type HoldingsReconcilePolicy,
} from "@/lib/paper-holdings-reconcile";
import { beijingDateLabel } from "@/lib/session-window";

/**
 * Persist declared-holding snapshots for a channel and reconcile them against
 * the desk's book.
 *
 * The desk's trade replay only consumes buy/sell legs, so a 持仓总结 never
 * reaches it as a leg. This pass reads the same classification ledger for
 * position-action rows, parses the ones that are statements, and reconciles
 * them against the simulated book the replay just produced.
 *
 * First-principles rule: a statement is evidence, not a trade. The default
 * policy is dry-run - the report is persisted for review and the book is left
 * untouched. Only an explicit per-channel auto_close closes a position the
 * statement names as closed and the desk can corroborate.
 */

export interface PaperHoldingsPersistResult {
  snapshots: number;
  autoClosed: number;
}

interface StatementSourceRow {
  sourceTable: string;
  sourceId: string;
  messageId: string | null;
  originalMessageId: string | null;
  content: string;
  ingestedAt: Date | null;
}

/** Load position-action source rows that look like holding statements. */
async function loadStatementRows(params: {
  channelId: string;
  signalContextVersion: number;
  start: Date;
  end: Date;
}): Promise<StatementSourceRow[]> {
  const { channelId, signalContextVersion, start, end } = params;
  const ledger = await prisma.signalClassification.findMany({
    where: {
      channelId,
      signalContextVersion,
      // A 持仓总结 is a statement regardless of which rule version classified
      // it. Filtering by the current parser version returns zero rows during a
      // version transition (production data lags the deployed version), which
      // is exactly when a statement must still reconcile.
      // A 持仓总结 classifies as position, but a combined
      // 持仓总结+今日止盈 classifies as sell (止盈 dominates). Both can be
      // statements, so load both; the parser filters to actual statements.
      action: { in: ["position", "sell"] },
      messageAt: { gte: start, lte: end },
    },
    select: { sourceTable: true, sourceId: true },
    take: 2_000,
  });
  if (ledger.length === 0) return [];

  const liveIds = ledger.filter((r) => r.sourceTable === "Message").map((r) => r.sourceId);
  const historyIds = ledger
    .filter((r) => r.sourceTable === "MessageHistory")
    .map((r) => r.sourceId);

  const [live, history] = await Promise.all([
    liveIds.length
      ? prisma.message.findMany({
          where: { id: { in: liveIds } },
          select: { id: true, content: true, ingestedAt: true },
        })
      : Promise.resolve([]),
    historyIds.length
      ? prisma.messageHistory.findMany({
          where: { id: { in: historyIds } },
          select: { id: true, originalMessageId: true, content: true, ingestedAt: true },
        })
      : Promise.resolve([]),
  ]);

  const rows: StatementSourceRow[] = [];
  for (const row of live) {
    rows.push({
      sourceTable: "Message",
      sourceId: row.id,
      messageId: row.id,
      originalMessageId: null,
      content: row.content,
      ingestedAt: row.ingestedAt,
    });
  }
  for (const row of history) {
    rows.push({
      sourceTable: "MessageHistory",
      sourceId: row.id,
      messageId: null,
      originalMessageId: row.originalMessageId,
      content: row.content,
      ingestedAt: row.ingestedAt,
    });
  }
  return rows;
}

/**
 * Reconcile every declared snapshot in the window against the book, persist
 * the reports, and (only under auto_close) close corroborated positions.
 *
 * Runs inside the channel's rebuild transaction so a snapshot and the book it
 * reconciles stay atomic.
 */
export async function persistHoldingsSnapshots(params: {
  tx: {
    paperHoldingsSnapshot: {
      upsert(args: unknown): Promise<unknown>;
      deleteMany(args: unknown): Promise<unknown>;
    };
    paperPosition: {
      findMany(args: unknown): Promise<Array<DeskPositionInput & { id: string }>>;
      deleteMany(args: unknown): Promise<unknown>;
    };
  };
  channelId: string;
  signalContextVersion: number;
  parserVersion: string;
  policyValue: string | null | undefined;
  start: Date;
  end: Date;
  deskPositions: readonly DeskPositionInput[];
}): Promise<PaperHoldingsPersistResult> {
  const {
    tx,
    channelId,
    signalContextVersion,
    parserVersion,
    policyValue,
    start,
    end,
    deskPositions,
  } = params;
  const policy: HoldingsReconcilePolicy = resolveHoldingsReconcilePolicy(policyValue);

  const rows = await loadStatementRows({
    channelId,
    signalContextVersion,
    start,
    end,
  });
  console.info("[holdings-reconcile] scan", {
    channelId,
    parserVersion,
    signalContextVersion,
    rows: rows.length,
    statements: rows.filter((row) => parsePaperHoldingsStatement(row.content).isStatement).length,
  });

  let snapshots = 0;
  let autoClosed = 0;
  for (const row of rows) {
    const statement = parsePaperHoldingsStatement(row.content);
    if (!statement.isStatement) continue;

    const report = reconcileHoldingsStatement({ statement, deskPositions });
    // Only an explicit auto_close may close a corroborated position here, and
    // only for a partial statement that names the position. An empty-book
    // declaration (持仓都取关 / 持仓：空仓) is never applied as a physical
    // delete: it is a time-agnostic wipe that runs after the replay wrote the
    // correct snapshot, deletes positions the statement never saw (any buy
    // after the message), and bypasses the ledger so PaperPosition, PaperLot
    // and PaperNav diverge. The empty-book liquidation belongs in the ledger
    // as time-stamped sell legs (handled by the trade replay), so this pass
    // only records the report and leaves the book intact.
    const appliedCloses: string[] =
      policy === "auto_close" && !report.isEmptyBook
        ? report.toClose.map((entry) => entry.code)
        : [];

    await tx.paperHoldingsSnapshot.upsert({
      where: {
        channelId_sourceTable_sourceId_signalContextVersion: {
          channelId,
          sourceTable: row.sourceTable,
          sourceId: row.sourceId,
          signalContextVersion,
        },
      },
      update: {
        sessionDate: row.ingestedAt ? beijingDateLabel(row.ingestedAt) : "",
        holdingsJson: JSON.stringify(statement.holdings),
        closedJson: JSON.stringify(statement.closed),
        unresolvedJson: JSON.stringify(statement.unresolvedNames),
        policy,
        reportJson: JSON.stringify(report),
        appliedClosesJson: JSON.stringify(appliedCloses),
        signalAt: row.ingestedAt,
      },
      create: {
        channelId,
        sourceTable: row.sourceTable,
        sourceId: row.sourceId,
        messageId: row.messageId,
        originalMessageId: row.originalMessageId,
        signalContextVersion,
        sessionDate: row.ingestedAt ? beijingDateLabel(row.ingestedAt) : "",
        holdingsJson: JSON.stringify(statement.holdings),
        closedJson: JSON.stringify(statement.closed),
        unresolvedJson: JSON.stringify(statement.unresolvedNames),
        policy,
        reportJson: JSON.stringify(report),
        appliedClosesJson: JSON.stringify(appliedCloses),
        signalAt: row.ingestedAt,
      },
    });
    snapshots += 1;

    // Auto-close only corroborated positions: the desk holds the code and the
    // statement explicitly says it was closed. Everything else stays. An
    // empty-book declaration no longer reaches this branch - it is recorded
    // in the report only, never deleted from the snapshot here.
    if (appliedCloses.length > 0) {
      await tx.paperPosition.deleteMany({
        where: { channelId, code: { in: appliedCloses } },
      });
      autoClosed += appliedCloses.length;
    }
  }
  return { snapshots, autoClosed };
}
