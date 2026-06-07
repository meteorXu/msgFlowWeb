import { prisma } from "@/lib/db";
import { logError, logInfo } from "@/lib/server-log";

export interface ReportRunInput {
  reportType: string;
  reportKey?: string | null;
  trigger?: string | null;
  windowStart?: Date | null;
  windowEnd?: Date | null;
  sourceCount?: number;
  messageCount?: number;
  chunkCount?: number;
  meta?: Record<string, unknown>;
}

export interface ReportRunFinishInput {
  status: "success" | "error" | "skipped";
  sourceCount?: number;
  messageCount?: number;
  chunkCount?: number;
  inputTokens?: number;
  outputTokens?: number;
  cost?: number;
  errorMessage?: string | null;
  meta?: Record<string, unknown>;
}

export async function startReportRun(input: ReportRunInput): Promise<string | null> {
  try {
    const run = await prisma.reportRun.create({
      data: {
        reportType: input.reportType,
        reportKey: input.reportKey ?? null,
        status: "running",
        trigger: input.trigger ?? null,
        windowStart: input.windowStart ?? null,
        windowEnd: input.windowEnd ?? null,
        sourceCount: input.sourceCount ?? 0,
        messageCount: input.messageCount ?? 0,
        chunkCount: input.chunkCount ?? 0,
        meta: input.meta ? JSON.stringify(input.meta) : null,
      },
      select: { id: true },
    });
    logInfo("report_run", "started", {
      runId: run.id,
      reportType: input.reportType,
      reportKey: input.reportKey,
      trigger: input.trigger,
    });
    return run.id;
  } catch (error) {
    logError("report_run", "start_failed", error, {
      reportType: input.reportType,
      reportKey: input.reportKey,
    });
    return null;
  }
}

export async function finishReportRun(
  runId: string | null,
  input: ReportRunFinishInput,
): Promise<void> {
  if (!runId) return;
  try {
    await prisma.reportRun.update({
      where: { id: runId },
      data: {
        status: input.status,
        sourceCount: input.sourceCount,
        messageCount: input.messageCount,
        chunkCount: input.chunkCount,
        inputTokens: input.inputTokens,
        outputTokens: input.outputTokens,
        cost: input.cost,
        errorMessage: input.errorMessage ?? null,
        meta: input.meta ? JSON.stringify(input.meta) : undefined,
        finishedAt: new Date(),
      },
    });
    logInfo("report_run", "finished", {
      runId,
      status: input.status,
      messageCount: input.messageCount,
      chunkCount: input.chunkCount,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      error: input.errorMessage,
    });
  } catch (error) {
    logError("report_run", "finish_failed", error, { runId, status: input.status });
  }
}
