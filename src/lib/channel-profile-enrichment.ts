import { prisma } from "@/lib/db";
import { extractJsonObject } from "@/lib/json-extract";
import { callLLM } from "@/lib/llm";
import { SIGNAL_RULE_VERSION } from "@/lib/trading-signal";
import {
  appendUniqueOcrText,
  extractSuccessfulOcrFromJson,
  normalizeHtmlWhitespace,
} from "@/lib/text-normalize";

const DESCRIPTION_SOURCE_MANUAL = "manual";
const DESCRIPTION_SOURCE_EXPERIENCE = "experience";
const EXPERIENCE_ACTION = "experience";
const PROFILE_SAMPLE_CHAR_BUDGET = 20_000;
const PROFILE_SAMPLE_MAX_COUNT = 80;
const PROFILE_EVIDENCE_QUERY_LIMIT = 320;
const EVIDENCE_EXCERPT_MAX_CHARS = 800;
const GENERATED_DESCRIPTION_MAX_CHARS = 60;
const GENERATION_ERROR_MAX_CHARS = 500;
const PROFILE_GENERATION_BLOCKED_PREFIX = "blocked:";

export const CHANNEL_PROFILE_SAMPLE_CHAR_BUDGET = PROFILE_SAMPLE_CHAR_BUDGET;
export const CHANNEL_PROFILE_SAMPLE_MAX_COUNT = PROFILE_SAMPLE_MAX_COUNT;

const ICON_BY_CATEGORY: Record<string, string> = {
  news: "📰",
  research: "📑",
  macro: "🌏",
  kol: "📊",
};

type ParsedProfile = { description?: string; style?: string };
type LiveSourceRow = {
  id: string;
  content: string;
  images: string | null;
  imagesList: Array<{ ocrText: string | null; ocrStatus: string }>;
};

export type EnrichResult = {
  channelId: string;
  name: string;
  description: string | null;
  style: string | null;
  icon: string | null;
  evidenceCount: number;
  skipped?: string;
  error?: string;
};

export interface ChannelProfileCandidate {
  id: string;
  name: string;
  category: string | null;
  icon: string | null;
  investmentStyle: string | null;
  description: string | null;
  descriptionSource: string | null;
  descriptionRuleVersion: string | null;
  descriptionSignalContextVersion: number | null;
  descriptionGeneratedAt: Date | null;
  descriptionGenerationError: string | null;
  signalContextVersion: number;
  weight: number;
  updatedAt: Date;
  experienceCount: number;
}

export type ChannelProfileCandidateSource = Omit<ChannelProfileCandidate, "experienceCount"> & {
  isActive: boolean;
};

export interface ExperienceClassificationRow {
  id: string;
  sourceTable: string;
  sourceId: string;
  messageId: string | null;
  originalMessageId: string | null;
  feishuMsgId: string | null;
  channelId: string;
  messageAt: Date;
  action: string | null;
  ruleVersion: string;
  signalContextVersion: number;
  matchedJson: string | null;
  evidenceJson: string | null;
  contextJson: string | null;
}

export interface ExperienceEvidenceDraft {
  classificationId: string;
  sourceTable: string;
  sourceId: string;
  messageId: string | null;
  originalMessageId: string | null;
  feishuMsgId: string | null;
  messageAt: Date;
  excerpt: string;
  matchedJson: string | null;
  evidenceJson: string | null;
  contextJson: string | null;
  ruleVersion: string;
  signalContextVersion: number;
}

export type ExperienceCount = {
  channelId: string;
  signalContextVersion: number;
  _count: { _all: number };
};

type ProfileProtectionState = Pick<
  ChannelProfileCandidate,
  | "description"
  | "descriptionSource"
  | "descriptionRuleVersion"
  | "descriptionSignalContextVersion"
  | "signalContextVersion"
>;

function contextKey(channelId: string, signalContextVersion: number): string {
  return `${channelId}:${signalContextVersion}`;
}

function isNonEmptyDescription(value: string | null): boolean {
  return Boolean(value?.trim());
}

function blockedGenerationError(
  ruleVersion: string,
  signalContextVersion: number,
): string {
  return `${PROFILE_GENERATION_BLOCKED_PREFIX}${ruleVersion}:${signalContextVersion}:`;
}

export function isProfileGenerationBlocked(
  channel: Pick<
    ChannelProfileCandidate,
    "descriptionGenerationError" | "descriptionRuleVersion" | "descriptionSignalContextVersion" | "signalContextVersion"
  >,
): boolean {
  const error = channel.descriptionGenerationError;
  if (!error?.startsWith(PROFILE_GENERATION_BLOCKED_PREFIX)) return false;
  const scopedPrefix = blockedGenerationError(SIGNAL_RULE_VERSION, channel.signalContextVersion);
  return error.startsWith(scopedPrefix);
}

export function needsExperienceProfile(channel: ProfileProtectionState): boolean {
  if (channel.descriptionSource === DESCRIPTION_SOURCE_MANUAL) return false;
  if (channel.descriptionSource === DESCRIPTION_SOURCE_EXPERIENCE) {
    return !(
      isNonEmptyDescription(channel.description)
      && channel.descriptionRuleVersion === SIGNAL_RULE_VERSION
      && channel.descriptionSignalContextVersion === channel.signalContextVersion
    );
  }
  if (channel.descriptionSource !== null) return false;
  return !isNonEmptyDescription(channel.description);
}

export function isCurrentExperienceClassification(
  row: Pick<ExperienceClassificationRow, "action" | "ruleVersion" | "signalContextVersion">,
  channelSignalContextVersion: number,
): boolean {
  return row.action === EXPERIENCE_ACTION
    && row.ruleVersion === SIGNAL_RULE_VERSION
    && row.signalContextVersion === channelSignalContextVersion;
}

export function buildProfileCandidates(
  channels: ChannelProfileCandidateSource[],
  experienceCounts: ExperienceCount[],
): ChannelProfileCandidate[] {
  const counts = new Map(
    experienceCounts.map((row) => [
      contextKey(row.channelId, row.signalContextVersion),
      row._count._all,
    ]),
  );

  return channels
    .filter((channel) =>
      channel.isActive
      && needsExperienceProfile(channel)
      && !isProfileGenerationBlocked(channel)
    )
    .map((channel) => ({
      ...channel,
      experienceCount: counts.get(contextKey(channel.id, channel.signalContextVersion)) ?? 0,
    }))
    .filter((channel) => channel.experienceCount > 0)
    .sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id));
}

function buildLiveImagesJson(row: LiveSourceRow): string | null {
  const successfulOcr = row.imagesList
    .filter((image) => image.ocrStatus === "success" && image.ocrText?.trim())
    .map((image) => ({ ocrStatus: "success", ocrText: image.ocrText }));
  return successfulOcr.length > 0 ? JSON.stringify(successfulOcr) : row.images;
}

export function buildExperienceEvidenceDraft(
  row: ExperienceClassificationRow,
  source: { content: string; imagesJson: string | null },
): ExperienceEvidenceDraft | null {
  const content = normalizeHtmlWhitespace(
    appendUniqueOcrText(source.content, extractSuccessfulOcrFromJson(source.imagesJson)),
  ).trim();
  if (!content) return null;

  return {
    classificationId: row.id,
    sourceTable: row.sourceTable,
    sourceId: row.sourceId,
    messageId: row.messageId,
    originalMessageId: row.originalMessageId,
    feishuMsgId: row.feishuMsgId,
    messageAt: row.messageAt,
    excerpt: content.slice(0, EVIDENCE_EXCERPT_MAX_CHARS),
    matchedJson: row.matchedJson,
    evidenceJson: row.evidenceJson,
    contextJson: row.contextJson,
    ruleVersion: row.ruleVersion,
    signalContextVersion: row.signalContextVersion,
  };
}

export function dedupeExperienceEvidenceDrafts(
  drafts: ExperienceEvidenceDraft[],
): ExperienceEvidenceDraft[] {
  const seen = new Set<string>();
  return drafts.filter((draft) => {
    const key = [draft.sourceTable, draft.sourceId, draft.ruleVersion, draft.signalContextVersion].join(":");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function selectExperienceEvidenceSamples(
  drafts: ExperienceEvidenceDraft[],
  maxCount = PROFILE_SAMPLE_MAX_COUNT,
  maxChars = PROFILE_SAMPLE_CHAR_BUDGET,
): ExperienceEvidenceDraft[] {
  const sorted = [...drafts].sort((a, b) => {
    const timeDiff = b.messageAt.getTime() - a.messageAt.getTime();
    return timeDiff !== 0 ? timeDiff : a.classificationId.localeCompare(b.classificationId);
  });
  const selected: ExperienceEvidenceDraft[] = [];
  let usedChars = 0;

  for (const draft of sorted) {
    if (selected.length >= maxCount) break;
    const excerpt = draft.excerpt.trim();
    if (!excerpt || usedChars + excerpt.length > maxChars) continue;
    selected.push(draft);
    usedChars += excerpt.length;
  }
  return selected;
}

export function parseProfileJson(raw: string): ParsedProfile {
  const parsed = extractJsonObject(raw);
  if (!parsed) return {};
  return {
    description: typeof parsed.description === "string" ? parsed.description.trim() : undefined,
    style: typeof parsed.style === "string" ? parsed.style.trim() : undefined,
  };
}

export function profilePrompt(
  name: string,
  evidenceCount: number,
  samples: ExperienceEvidenceDraft[],
): string {
  return `你是投资频道资料编辑。下面只提供当前规则版本确认的“个人经验”消息片段。

请只根据这些片段总结这个 KOL 可复用的方法、纪律或观察框架，不要写某一天的具体买卖、个股推荐、收益承诺或片段里没有的事实。

要求：
1. description：一句话，不超过 60 个中文字符，说明这个频道稳定的经验/方法侧重，不要用“这是一个...”开头。
2. style：4-8 个字的投资风格标签，如短线游资、仓位管理、趋势跟随；证据不足时输出“综合策略”。
3. 只输出 JSON：{"description":"...","style":"..."}

频道名：${name}
个人经验证据数：${evidenceCount}
证据片段：
${samples.map((item, index) => `${index + 1}. ${item.excerpt}`).join("\n")}`;
}

async function loadExperienceCounts() {
  const rows = await prisma.signalClassification.groupBy({
    by: ["channelId", "signalContextVersion"] as const,
    where: { action: EXPERIENCE_ACTION, ruleVersion: SIGNAL_RULE_VERSION },
    _count: { _all: true },
  });
  return rows as ExperienceCount[];
}

async function loadCandidateChannels(): Promise<ChannelProfileCandidate[]> {
  const [channels, counts] = await Promise.all([
    prisma.channel.findMany({
      where: { isActive: true },
      orderBy: [{ weight: "desc" }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        category: true,
        icon: true,
        investmentStyle: true,
        description: true,
        descriptionSource: true,
        descriptionRuleVersion: true,
        descriptionSignalContextVersion: true,
        descriptionGeneratedAt: true,
        descriptionGenerationError: true,
        signalContextVersion: true,
        weight: true,
        updatedAt: true,
        isActive: true,
      },
    }),
    loadExperienceCounts(),
  ]);
  return buildProfileCandidates(channels, counts);
}

export async function countRemainingExperienceProfiles(): Promise<number> {
  return (await loadCandidateChannels()).length;
}

async function loadExperienceRows(
  channel: Pick<ChannelProfileCandidate, "id" | "signalContextVersion">,
): Promise<ExperienceClassificationRow[]> {
  return prisma.signalClassification.findMany({
    where: {
      channelId: channel.id,
      action: EXPERIENCE_ACTION,
      ruleVersion: SIGNAL_RULE_VERSION,
      signalContextVersion: channel.signalContextVersion,
    },
    orderBy: [{ messageAt: "desc" }, { id: "asc" }],
    take: PROFILE_EVIDENCE_QUERY_LIMIT,
    select: {
      id: true,
      sourceTable: true,
      sourceId: true,
      messageId: true,
      originalMessageId: true,
      feishuMsgId: true,
      channelId: true,
      messageAt: true,
      action: true,
      ruleVersion: true,
      signalContextVersion: true,
      matchedJson: true,
      evidenceJson: true,
      contextJson: true,
    },
  });
}

async function loadEvidenceSources(
  rows: ExperienceClassificationRow[],
): Promise<Map<string, { content: string; imagesJson: string | null }>> {
  const liveIds = rows.filter((row) => row.sourceTable === "Message").map((row) => row.sourceId);
  const historyIds = rows.filter((row) => row.sourceTable === "MessageHistory").map((row) => row.sourceId);
  const [liveRows, historyRows] = await Promise.all([
    liveIds.length > 0
      ? prisma.message.findMany({
          where: { id: { in: liveIds } },
          select: {
            id: true,
            content: true,
            images: true,
            imagesList: { select: { ocrText: true, ocrStatus: true } },
          },
        })
      : Promise.resolve([] as LiveSourceRow[]),
    historyIds.length > 0 || liveIds.length > 0
      ? prisma.messageHistory.findMany({
          where: {
            OR: [
              ...(historyIds.length > 0 ? [{ id: { in: historyIds } }] : []),
              ...(liveIds.length > 0 ? [{ originalMessageId: { in: liveIds } }] : []),
            ],
          },
          select: { id: true, originalMessageId: true, content: true, imagesJson: true },
        })
      : Promise.resolve([] as Array<{
          id: string;
          originalMessageId: string;
          content: string;
          imagesJson: string | null;
        }>),
  ]);

  const sources = new Map<string, { content: string; imagesJson: string | null }>();
  for (const row of liveRows) {
    sources.set(row.id, { content: row.content, imagesJson: buildLiveImagesJson(row) });
    sources.set(`live:${row.id}`, { content: row.content, imagesJson: buildLiveImagesJson(row) });
  }
  for (const row of historyRows) {
    const source = { content: row.content, imagesJson: row.imagesJson };
    sources.set(`history:${row.id}`, source);
    sources.set(`history:${row.originalMessageId}`, source);
  }

  const resolved = new Map<string, { content: string; imagesJson: string | null }>();
  for (const row of rows) {
    const source = row.sourceTable === "MessageHistory"
      ? sources.get(`history:${row.sourceId}`)
      : sources.get(`live:${row.sourceId}`)
        ?? (row.originalMessageId ? sources.get(`history:${row.originalMessageId}`) : undefined)
        ?? sources.get(`history:${row.sourceId}`);
    if (source) resolved.set(row.id, source);
  }
  return resolved;
}

async function persistEvidence(channelId: string, drafts: ExperienceEvidenceDraft[]): Promise<number> {
  if (drafts.length === 0) return 0;
  const result = await prisma.channelProfileEvidence.createMany({
    data: drafts.map((draft) => ({ ...draft, channelId })),
    skipDuplicates: true,
  });
  return result.count;
}

async function recordGenerationError(
  channelId: string,
  error: string,
  blockedContext?: { signalContextVersion: number },
): Promise<void> {
  const storedError = blockedContext
    ? `${blockedGenerationError(SIGNAL_RULE_VERSION, blockedContext.signalContextVersion)}${error}`
    : error;
  await prisma.channel.update({
    where: { id: channelId },
    data: { descriptionGenerationError: storedError.slice(0, GENERATION_ERROR_MAX_CHARS) },
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function enrichChannelProfiles(batchSize = 5): Promise<{
  processed: number;
  remaining: number;
  results: EnrichResult[];
}> {
  const candidates = (await loadCandidateChannels()).slice(
    0,
    Math.max(1, Math.min(20, Math.floor(batchSize))),
  );
  const results: EnrichResult[] = [];

  for (const channel of candidates) {
    try {
      const rows = await loadExperienceRows(channel);
      const sourceMap = await loadEvidenceSources(rows);
      const drafts = dedupeExperienceEvidenceDrafts(
        rows
          .map((row) => {
            const source = sourceMap.get(row.id);
            return source ? buildExperienceEvidenceDraft(row, source) : null;
          })
          .filter((draft): draft is ExperienceEvidenceDraft => Boolean(draft)),
      );

      if (drafts.length === 0) {
        const error = "Current rule has experience classifications but no readable source text.";
        await recordGenerationError(channel.id, error, {
          signalContextVersion: channel.signalContextVersion,
        });
        results.push({
          channelId: channel.id,
          name: channel.name,
          description: null,
          style: null,
          icon: null,
          evidenceCount: 0,
          skipped: "当前规则的个人经验证据没有可读取正文",
        });
        continue;
      }

      await persistEvidence(channel.id, drafts);
      const samples = selectExperienceEvidenceSamples(drafts);
      const llm = await callLLM({
        messages: [{ role: "user", content: profilePrompt(channel.name, drafts.length, samples) }],
        maxTokens: 300,
        timeoutMs: 45_000,
        purpose: "channel-profile-experience-enrichment",
      });

      if (!llm.ok) {
        const error = llm.error.slice(0, GENERATION_ERROR_MAX_CHARS);
        await recordGenerationError(channel.id, error);
        results.push({
          channelId: channel.id,
          name: channel.name,
          description: null,
          style: null,
          icon: null,
          evidenceCount: drafts.length,
          error,
        });
        continue;
      }

      const parsed = parseProfileJson(llm.content);
      const description = parsed.description
        ?.replace(/\s+/g, " ")
        .trim()
        .slice(0, GENERATED_DESCRIPTION_MAX_CHARS);
      if (!description) {
        const error = "模型未返回有效 description";
        await recordGenerationError(channel.id, error);
        results.push({
          channelId: channel.id,
          name: channel.name,
          description: null,
          style: null,
          icon: null,
          evidenceCount: drafts.length,
          error,
        });
        continue;
      }

      const style = parsed.style && parsed.style !== "综合策略"
        ? parsed.style.trim().slice(0, 8)
        : null;
      const icon = channel.icon
        || (channel.category ? ICON_BY_CATEGORY[channel.category] : undefined)
        || "📢";

      const updated = await prisma.channel.updateMany({
        where: { id: channel.id, updatedAt: channel.updatedAt },
        data: {
          description,
          descriptionSource: DESCRIPTION_SOURCE_EXPERIENCE,
          descriptionRuleVersion: SIGNAL_RULE_VERSION,
          descriptionSignalContextVersion: channel.signalContextVersion,
          descriptionGeneratedAt: new Date(),
          descriptionGenerationError: null,
          ...(channel.investmentStyle === null && style ? { investmentStyle: style } : {}),
          ...(channel.icon === null ? { icon } : {}),
        },
      });

      if (updated.count === 0) {
        results.push({
          channelId: channel.id,
          name: channel.name,
          description: null,
          style: null,
          icon: null,
          evidenceCount: drafts.length,
          skipped: "频道描述在生成期间被修改，已保留人工内容",
        });
        continue;
      }

      results.push({
        channelId: channel.id,
        name: channel.name,
        description,
        style: channel.investmentStyle ?? style,
        icon: channel.icon ?? icon,
        evidenceCount: drafts.length,
      });
    } catch (error) {
      const message = errorMessage(error).slice(0, GENERATION_ERROR_MAX_CHARS);
      await recordGenerationError(channel.id, message).catch(() => undefined);
      results.push({
        channelId: channel.id,
        name: channel.name,
        description: null,
        style: null,
        icon: null,
        evidenceCount: 0,
        error: message,
      });
    }
  }

  const remaining = await countRemainingExperienceProfiles();
  return { processed: results.length, remaining, results };
}
