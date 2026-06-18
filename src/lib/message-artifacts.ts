import { createHash } from "crypto";
import { prisma } from "@/lib/db";
import { callLLM } from "@/lib/llm";
import { finishReportRun, startReportRun } from "@/lib/report-run";
import { logInfo, logWarn } from "@/lib/server-log";

const AUDIO_URL_PATTERN = /\.(mp3|m4a|wav|webm|aac|flac|ogg)(?:[?#].*)?$/i;
const AUDIO_TEXT_LIMIT = 24_000;
const AUDIO_TRANSCRIPT_REQUIRED_MESSAGE =
  "audio transcript missing; MiniMax-M2.7 public chat/file APIs do not reliably accept mp3 audio input, waiting for ASR/extracted text";

export function isAudioUrl(url: string): boolean {
  return AUDIO_URL_PATTERN.test(url);
}

function sourceHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function buildAudioSummaryMessages(input: { url: string; rawText: string }) {
  return [
    {
      role: "system" as const,
      content:
        "你是A股机构音频材料摘要助手。只基于给定转写文本输出中文摘要，不编造未出现的股票、价格、评级或结论。",
    },
    {
      role: "user" as const,
      content: JSON.stringify({
        task:
          "将这段音频转写压缩成可供研究聚合引用的摘要。输出：1) 核心观点 3-6 条；2) 涉及板块/标的；3) 分歧或风险；4) 可追踪线索。避免逐字复述。",
        url: input.url,
        transcript: input.rawText.slice(0, AUDIO_TEXT_LIMIT),
      }),
    },
  ];
}

export async function processAudioLinkSummaries(opts: {
  limit?: number;
  trigger?: string;
} = {}) {
  const limit = opts.limit ?? 20;
  const runId = await startReportRun({
    reportType: "media_summary",
    trigger: opts.trigger ?? "worker",
    meta: { kind: "audio_summary", limit },
  });

  const rows = await prisma.messageLink.findMany({
    where: {
      OR: [
        { url: { contains: ".mp3", mode: "insensitive" } },
        { url: { contains: ".m4a", mode: "insensitive" } },
        { url: { contains: ".wav", mode: "insensitive" } },
        { url: { contains: ".webm", mode: "insensitive" } },
        { url: { contains: ".aac", mode: "insensitive" } },
        { url: { contains: ".flac", mode: "insensitive" } },
        { url: { contains: ".ogg", mode: "insensitive" } },
      ],
      NOT: {
        artifacts: {
          some: {
            kind: "audio_summary",
            status: "success",
          },
        },
      },
    },
    include: {
      artifacts: {
        where: { kind: { in: ["audio_summary", "audio_transcript"] } },
        orderBy: { updatedAt: "desc" },
      },
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  let success = 0;
  let pendingTranscript = 0;
  let failed = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cost = 0;

  logInfo("message_artifacts", "audio_scan_started", { count: rows.length, limit });

  for (const link of rows) {
    if (!isAudioUrl(link.url)) continue;
    const transcriptArtifact = link.artifacts.find(
      (item) => item.kind === "audio_transcript" && item.status === "success",
    );
    const summaryArtifact = link.artifacts.find((item) => item.kind === "audio_summary");
    const rawText = transcriptArtifact?.rawText?.trim() || link.extractedText?.trim() || "";
    const hash = rawText ? sourceHash(rawText) : null;

    if (!rawText) {
      if (summaryArtifact) {
        await prisma.messageArtifact.update({
          where: { id: summaryArtifact.id },
          data: {
            status: "pending_transcript",
            errorMessage: AUDIO_TRANSCRIPT_REQUIRED_MESSAGE,
            finishedAt: new Date(),
          },
        });
      } else {
        await prisma.messageArtifact.create({
          data: {
            messageId: link.messageId,
            linkId: link.id,
            kind: "audio_summary",
            status: "pending_transcript",
            errorMessage: AUDIO_TRANSCRIPT_REQUIRED_MESSAGE,
            finishedAt: new Date(),
          },
        });
      }
      pendingTranscript += 1;
      logWarn("message_artifacts", "audio_transcript_missing", {
        linkId: link.id,
        messageId: link.messageId,
        url: link.url,
      });
      continue;
    }

    if (summaryArtifact?.status === "success" && summaryArtifact.sourceHash === hash) {
      success += 1;
      continue;
    }

    const artifact = summaryArtifact
      ? await prisma.messageArtifact.update({
          where: { id: summaryArtifact.id },
          data: {
            status: "running",
            rawText,
            sourceHash: hash,
            errorMessage: null,
            startedAt: new Date(),
            finishedAt: null,
          },
        })
      : await prisma.messageArtifact.create({
          data: {
            messageId: link.messageId,
            linkId: link.id,
            kind: "audio_summary",
            status: "running",
            rawText,
            sourceHash: hash,
            startedAt: new Date(),
          },
        });

    const result = await callLLM({
      messages: buildAudioSummaryMessages({ url: link.url, rawText }),
      temperature: 0.2,
      maxTokens: 1400,
      timeoutMs: 90_000,
      purpose: "audio_summary",
    });

    if (!result.ok) {
      failed += 1;
      await prisma.messageArtifact.update({
        where: { id: artifact.id },
        data: {
          status: "failed",
          errorMessage: result.error,
          model: result.model,
          provider: result.provider,
          finishedAt: new Date(),
        },
      });
      continue;
    }

    success += 1;
    inputTokens += result.inputTokens;
    outputTokens += result.outputTokens;
    cost += result.cost;
    await prisma.messageArtifact.update({
      where: { id: artifact.id },
      data: {
        status: "success",
        content: result.content.trim(),
        model: result.model,
        provider: result.provider,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        cost: result.cost,
        errorMessage: null,
        finishedAt: new Date(),
      },
    });
  }

  await finishReportRun(runId, {
    status: failed > 0 ? "error" : "success",
    sourceCount: rows.length,
    messageCount: rows.length,
    inputTokens,
    outputTokens,
    cost,
    errorMessage: failed > 0 ? `${failed} audio summaries failed` : null,
    meta: { success, pendingTranscript, failed },
  });

  return { ok: failed === 0, scanned: rows.length, success, pendingTranscript, failed };
}
