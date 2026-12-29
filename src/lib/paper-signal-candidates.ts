import { prisma } from "@/lib/db";
import type { PaperDigestVerdict, PaperEligibility } from "@/lib/paper-eligibility";

/**
 * 规则买卖候选的旁路落库（#130：买卖候选落库 + 待确认队列）。
 *
 * 背景：模拟盘只成交「规则买卖候选 + 盘中 LLM 汇总 confirmedIds」的消息。
 * 未评审（unreviewed）、当日无汇总（no_digest）、被判噪音（noise）的候选过去
 * 被静默丢弃，既没有 PaperSignal 也没有 PaperRejectedSignal，界面上看不到，
 * 只能人工翻消息改判。
 *
 * 这张表在 eligibility 判定之后把**每一条**规则买卖候选都记一行，无论是否
 * 可执行。它是纯旁路记录：
 *   - 不参与成交、不改变 decidePaperEligibility 的任何判定；
 *   - 写入失败不能影响模拟盘重放（调用方必须 try/catch）；
 *   - 幂等：同一 (channelId, messageId, signalContextVersion) 重复写入只更新。
 */

/** 丢弃原因分类（可执行候选为 null）。 */
export const PAPER_CANDIDATE_DROP_REASONS = [
  "digest_unreviewed",
  "digest_noise",
  "digest_missing",
  "missing_published_date",
  "manual_override_veto",
  "channel_disabled",
  "other",
] as const;

export type PaperCandidateDropReason = (typeof PAPER_CANDIDATE_DROP_REASONS)[number];

export const PAPER_CANDIDATE_DROP_REASON_LABELS: Record<PaperCandidateDropReason, string> = {
  digest_unreviewed: "LLM 未评审",
  digest_noise: "LLM 判为噪音",
  digest_missing: "当日无汇总",
  missing_published_date: "缺少发布日期",
  manual_override_veto: "人工改判否决",
  channel_disabled: "频道已关闭信号",
  other: "其他",
};

export const PAPER_CANDIDATE_DIGEST_VERDICTS: readonly PaperDigestVerdict[] = [
  "confirmed",
  "noise",
  "unreviewed",
  "no_digest",
];

/**
 * 把 decidePaperEligibility 的结论映射成队列可筛选的丢弃原因。
 * 可执行的候选返回 null（它们不是「被丢弃」的候选）。
 */
export function classifyPaperCandidateDropReason(params: {
  eligibility: Pick<PaperEligibility, "executable" | "source" | "reason">;
}): PaperCandidateDropReason | null {
  const { eligibility } = params;
  if (eligibility.executable) return null;
  if (eligibility.source === "channel_disabled") return "channel_disabled";
  if (eligibility.source === "manual_override") return "manual_override_veto";
  switch (eligibility.reason) {
    case "digest_noise":
      return "digest_noise";
    case "digest_unreviewed":
      return "digest_unreviewed";
    case "digest_missing":
      return "digest_missing";
    case "missing_published_date":
      return "missing_published_date";
    default:
      return "other";
  }
}

export interface PaperCandidateSubject {
  subjectResolved: boolean;
  subjectCode: string | null;
  subjectName: string | null;
  subjectNote: string | null;
}

export interface PaperCandidateIntentLike {
  code: string;
  name: string;
}

/**
 * analyzePaperActionIntents 的结构化子集。这里刻意不 import paper-trading：
 * paper-trading 在加载路径里调用本模块，反向 import 会形成运行时循环依赖。
 */
export interface PaperCandidateAnalysisLike {
  executable: readonly PaperCandidateIntentLike[];
  issues: readonly (PaperCandidateIntentLike & { reason: string })[];
  etfs: readonly PaperCandidateIntentLike[];
  blockedTargetless?: { reason: string; action: string } | undefined;
}

/** 标的是否解析出来：只有「可执行意图」才算解析成功。 */
export function paperCandidateSubject(
  analysis: PaperCandidateAnalysisLike,
): PaperCandidateSubject {
  const executable = analysis.executable ?? [];
  if (executable.length > 0) {
    const [first, ...rest] = executable;
    return {
      subjectResolved: true,
      subjectCode: first!.code,
      subjectName: first!.name,
      subjectNote:
        rest.length > 0
          ? `共 ${executable.length} 个标的：${executable.map((item) => item.code).join("、")}`
          : null,
    };
  }
  const issue = analysis.issues?.[0];
  if (issue) {
    return {
      subjectResolved: false,
      subjectCode: issue.code,
      subjectName: issue.name,
      subjectNote: issue.reason,
    };
  }
  if (analysis.blockedTargetless) {
    return {
      subjectResolved: false,
      subjectCode: null,
      subjectName: null,
      subjectNote: `无标的指令：${analysis.blockedTargetless.reason}`,
    };
  }
  const etf = analysis.etfs?.[0];
  if (etf) {
    return {
      subjectResolved: false,
      subjectCode: etf.code,
      subjectName: etf.name,
      subjectNote: "etf_only",
    };
  }
  return {
    subjectResolved: false,
    subjectCode: null,
    subjectName: null,
    subjectNote: "no_subject",
  };
}

export interface PaperSignalCandidateInput {
  channelId: string;
  channelName: string | null;
  /** 逻辑消息 id：Message.id 或 MessageHistory.originalMessageId。 */
  messageId: string;
  sourceTable: string;
  sourceId: string;
  signalContextVersion: number;
  ruleAction: "buy" | "sell";
  publishedDate: string | null;
  signalAt: Date | null;
  digestVerdict: PaperDigestVerdict;
  eligibilitySource: string;
  eligibilityReason: string;
  executable: boolean;
  dropReason: PaperCandidateDropReason | null;
  subjectResolved: boolean;
  subjectCode: string | null;
  subjectName: string | null;
  subjectNote: string | null;
  content: string | null;
  ruleVersion: string | null;
}

/** 模拟盘加载器交给本模块的候选行（结构化，不依赖 paper-trading 的类型）。 */
export interface PaperCandidateSourceRow {
  channelId: string;
  channelName?: string | null;
  kolNickname?: string | null;
  /** 逻辑消息 id；缺省时退回 sourceId。 */
  messageId?: string | null;
  sourceTable: string;
  sourceId: string;
  signalContextVersion?: number;
  ruleAction?: string | null;
  publishedDate?: string | null;
  signalAt?: Date | null;
  digestVerdict: PaperDigestVerdict;
  eligibility: PaperEligibility;
  content?: string | null;
}

/** 只有规则层判出的买卖候选才落库；其他行返回 null。 */
export function buildPaperSignalCandidateInput(params: {
  row: PaperCandidateSourceRow;
  subject: PaperCandidateSubject;
  ruleVersion?: string | null;
}): PaperSignalCandidateInput | null {
  const { row, subject } = params;
  const ruleAction = row.ruleAction;
  if (ruleAction !== "buy" && ruleAction !== "sell") return null;
  const messageId = (row.messageId ?? row.sourceId ?? "").trim();
  if (!messageId) return null;
  const eligibility = row.eligibility;
  return {
    channelId: row.channelId,
    channelName: row.channelName ?? null,
    messageId,
    sourceTable: row.sourceTable,
    sourceId: row.sourceId,
    signalContextVersion: row.signalContextVersion ?? 1,
    ruleAction,
    publishedDate: row.publishedDate ?? null,
    signalAt: row.signalAt ?? null,
    digestVerdict: row.digestVerdict,
    eligibilitySource: eligibility.source,
    eligibilityReason: eligibility.reason ?? "",
    executable: eligibility.executable,
    dropReason: classifyPaperCandidateDropReason({ eligibility }),
    subjectResolved: subject.subjectResolved,
    subjectCode: subject.subjectCode,
    subjectName: subject.subjectName,
    subjectNote: subject.subjectNote,
    content: row.content ?? null,
    ruleVersion: params.ruleVersion ?? null,
  };
}

export function paperSignalCandidateKey(
  input: Pick<PaperSignalCandidateInput, "channelId" | "messageId" | "signalContextVersion">,
): string {
  return [input.channelId, input.messageId, String(input.signalContextVersion)].join("|");
}

/** 同一批次内按唯一键去重，后写入的覆盖先写入的。 */
export function dedupePaperSignalCandidates(
  inputs: readonly PaperSignalCandidateInput[],
): PaperSignalCandidateInput[] {
  const byKey = new Map<string, PaperSignalCandidateInput>();
  for (const input of inputs) {
    byKey.set(paperSignalCandidateKey(input), input);
  }
  return [...byKey.values()];
}

export interface PaperSignalCandidateUpsertArgs {
  where: {
    channelId_messageId_signalContextVersion: {
      channelId: string;
      messageId: string;
      signalContextVersion: number;
    };
  };
  create: Record<string, unknown>;
  update: Record<string, unknown>;
}

/** 最小写入接口：既接受真实 Prisma client，也接受单测里的假实现。 */
export interface PaperSignalCandidateWriter {
  paperSignalCandidate: {
    upsert(args: PaperSignalCandidateUpsertArgs): Promise<unknown>;
  };
}

export const PAPER_CANDIDATE_UPSERT_CONCURRENCY = 20;

export function paperSignalCandidateData(
  input: PaperSignalCandidateInput,
): Record<string, unknown> {
  return {
    channelId: input.channelId,
    channelName: input.channelName,
    messageId: input.messageId,
    sourceTable: input.sourceTable,
    sourceId: input.sourceId,
    signalContextVersion: input.signalContextVersion,
    ruleAction: input.ruleAction,
    publishedDate: input.publishedDate,
    signalAt: input.signalAt,
    digestVerdict: input.digestVerdict,
    eligibilitySource: input.eligibilitySource,
    eligibilityReason: input.eligibilityReason,
    executable: input.executable,
    dropReason: input.dropReason,
    subjectResolved: input.subjectResolved,
    subjectCode: input.subjectCode,
    subjectName: input.subjectName,
    subjectNote: input.subjectNote,
    content: input.content,
    ruleVersion: input.ruleVersion,
  };
}

/** 幂等写入：同一候选重复执行只更新同一行，绝不产生第二行。 */
export async function upsertPaperSignalCandidates(
  inputs: readonly PaperSignalCandidateInput[],
  db: PaperSignalCandidateWriter = prisma as unknown as PaperSignalCandidateWriter,
): Promise<{ upserted: number; deduped: number }> {
  const unique = dedupePaperSignalCandidates(inputs);
  let upserted = 0;
  for (let index = 0; index < unique.length; index += PAPER_CANDIDATE_UPSERT_CONCURRENCY) {
    const chunk = unique.slice(index, index + PAPER_CANDIDATE_UPSERT_CONCURRENCY);
    await Promise.all(
      chunk.map((input) => {
        const data = paperSignalCandidateData(input);
        return db.paperSignalCandidate.upsert({
          where: {
            channelId_messageId_signalContextVersion: {
              channelId: input.channelId,
              messageId: input.messageId,
              signalContextVersion: input.signalContextVersion,
            },
          },
          create: data,
          update: data,
        });
      }),
    );
    upserted += chunk.length;
  }
  return { upserted, deduped: inputs.length - unique.length };
}

/** 对一批候选行落库；非买卖候选自动跳过。 */
export async function recordPaperSignalCandidates(params: {
  rows: readonly PaperCandidateSourceRow[];
  resolveSubject: (row: PaperCandidateSourceRow) => PaperCandidateSubject;
  ruleVersion?: string | null;
  db?: PaperSignalCandidateWriter;
}): Promise<{ upserted: number; deduped: number }> {
  const inputs: PaperSignalCandidateInput[] = [];
  for (const row of params.rows) {
    // 非买卖候选直接跳过：不要为它们白跑一次标的解析。
    if (row.ruleAction !== "buy" && row.ruleAction !== "sell") continue;
    const subject = params.resolveSubject(row);
    const input = buildPaperSignalCandidateInput({
      row,
      subject,
      ruleVersion: params.ruleVersion ?? null,
    });
    if (input) inputs.push(input);
  }
  return upsertPaperSignalCandidates(inputs, params.db);
}

export interface PaperSignalCandidateListFilters {
  channelId?: string | null;
  /** 北京时间发布日下界 YYYY-MM-DD（含）。 */
  from?: string | null;
  /** 北京时间发布日上界 YYYY-MM-DD（含）。 */
  to?: string | null;
  /** 丢弃原因，单值或逗号分隔多值。 */
  dropReason?: string | null;
  /** digest 判定，单值或逗号分隔多值。 */
  digestVerdict?: string | null;
  /** 默认 true：只看被丢弃（未评审 / 无汇总 / 被拒）的候选。 */
  onlyDropped?: boolean;
  limit?: number;
}

export const PAPER_CANDIDATE_LIST_LIMIT_MAX = 500;
export const PAPER_CANDIDATE_LIST_LIMIT_DEFAULT = 200;

function splitList(value: string | null | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

/** 纯函数：把筛选条件翻译成 Prisma where，供列表接口与单测共用。 */
export function buildPaperSignalCandidateWhere(
  filters: PaperSignalCandidateListFilters,
): Record<string, unknown> {
  const where: Record<string, unknown> = {};
  const channelId = filters.channelId?.trim();
  if (channelId) where.channelId = channelId;

  const publishedDate: Record<string, string> = {};
  const from = filters.from?.trim();
  const to = filters.to?.trim();
  if (from) publishedDate.gte = from;
  if (to) publishedDate.lte = to;
  if (Object.keys(publishedDate).length > 0) where.publishedDate = publishedDate;

  const dropReasons = splitList(filters.dropReason);
  if (dropReasons.length === 1) where.dropReason = dropReasons[0];
  else if (dropReasons.length > 1) where.dropReason = { in: dropReasons };

  const verdicts = splitList(filters.digestVerdict);
  if (verdicts.length === 1) where.digestVerdict = verdicts[0];
  else if (verdicts.length > 1) where.digestVerdict = { in: verdicts };

  // 默认只看被丢弃的候选：未评审、无汇总、被拒（noise / 人工否决 / 频道关闭）。
  if (filters.onlyDropped !== false) where.executable = false;

  return where;
}

export function paperSignalCandidateListLimit(limit?: number): number {
  const raw = Number.isFinite(limit) ? Math.floor(limit as number) : PAPER_CANDIDATE_LIST_LIMIT_DEFAULT;
  if (raw <= 0) return PAPER_CANDIDATE_LIST_LIMIT_DEFAULT;
  return Math.min(raw, PAPER_CANDIDATE_LIST_LIMIT_MAX);
}

export interface PaperSignalCandidateListItem {
  id: string;
  channelId: string;
  channelName: string | null;
  messageId: string;
  sourceTable: string;
  sourceId: string;
  signalContextVersion: number;
  ruleAction: string;
  publishedDate: string | null;
  signalAt: string | null;
  digestVerdict: string;
  eligibilitySource: string;
  eligibilityReason: string;
  executable: boolean;
  dropReason: string | null;
  subjectResolved: boolean;
  subjectCode: string | null;
  subjectName: string | null;
  subjectNote: string | null;
  content: string | null;
  ruleVersion: string | null;
  updatedAt: string;
  /** 现有 SignalOverride 的人工改判（若有）。 */
  overrideKind: string | null;
}

export async function listPaperSignalCandidates(
  filters: PaperSignalCandidateListFilters,
  db: typeof prisma = prisma,
): Promise<{ items: PaperSignalCandidateListItem[]; limit: number }> {
  const where = buildPaperSignalCandidateWhere(filters);
  const take = paperSignalCandidateListLimit(filters.limit);
  const rows = await db.paperSignalCandidate.findMany({
    where: where as never,
    orderBy: [
      { publishedDate: "desc" },
      { signalAt: "desc" },
      { id: "desc" },
    ],
    take,
  });
  const messageIds = [...new Set(rows.map((row) => row.messageId))];
  const overrides = messageIds.length
    ? await db.signalOverride.findMany({
        where: { messageId: { in: messageIds } },
        select: { messageId: true, kind: true },
      })
    : [];
  const overrideByMessageId = new Map(overrides.map((row) => [row.messageId, row.kind]));

  return {
    limit: take,
    items: rows.map((row) => ({
      id: row.id,
      channelId: row.channelId,
      channelName: row.channelName,
      messageId: row.messageId,
      sourceTable: row.sourceTable,
      sourceId: row.sourceId,
      signalContextVersion: row.signalContextVersion,
      ruleAction: row.ruleAction,
      publishedDate: row.publishedDate,
      signalAt: row.signalAt ? row.signalAt.toISOString() : null,
      digestVerdict: row.digestVerdict,
      eligibilitySource: row.eligibilitySource,
      eligibilityReason: row.eligibilityReason,
      executable: row.executable,
      dropReason: row.dropReason,
      subjectResolved: row.subjectResolved,
      subjectCode: row.subjectCode,
      subjectName: row.subjectName,
      subjectNote: row.subjectNote,
      content: row.content,
      ruleVersion: row.ruleVersion,
      updatedAt: row.updatedAt.toISOString(),
      overrideKind: overrideByMessageId.get(row.messageId) ?? null,
    })),
  };
}