import { callLLM, type CallLLMOptions, type LLMMessage } from "@/lib/llm";
import {
  runChunkedSummary,
  type MapReduceSummaryResult,
} from "@/lib/map-reduce-summary";
import {
  researchChunkPrompt,
  researchSectionIncrementalMergePrompt,
  researchSectionMergePrompt,
  researchSectionSystemPrompt,
  researchSystemPrompt,
} from "@/lib/research-digest-prompts";
import { buildResearchDigestSections } from "@/lib/research-digest-structure";
import type { ResearchDigestSection } from "@/lib/research-digest-types";
import { logInfo, logWarn } from "@/lib/server-log";

type ResearchWindow = { startLabel: string; endLabel: string };
type SectionId = ResearchDigestSection["id"];

interface SectionMergeConfig {
  id: SectionId;
  title: string;
  maxTokens: number;
}

/**
 * 各栏目合并时的输出预算 —— **一律定死 16000**。
 *
 * 之前是 3200~4600：主模型 M3.1 强制自适应思考，思考和正文共用 max_tokens，
 * 预算被思考吃光，正文就是空的，整个研报摘要就废了
 * （2026-11-12 之后连着 24 次失败）。
 * 合并的材料是全部分块的摘要 —— 研报内容本来就多，
 * 给一个统一的、够大的数，别再按栏目抠抠索索。
 */
const SECTION_MERGE_CONFIGS: SectionMergeConfig[] = [
  { id: "mainlines", title: "今日主线", maxTokens: 16000 },
  { id: "catalysts", title: "机会与催化", maxTokens: 16000 },
  { id: "risks", title: "分歧与风险", maxTokens: 16000 },
  { id: "channels", title: "分频道摘要", maxTokens: 16000 },
  { id: "watchlist", title: "跟踪清单", maxTokens: 16000 },
];

const EMPTY_SECTION_TEXT = "暂无足够材料。";

interface ResearchDigestSectionedResult extends MapReduceSummaryResult {
  sectionMergeCount: number;
}

interface SectionMergeSuccess {
  section: SectionMergeConfig;
  content: string;
  model: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  latencyMs: number;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractSectionBody(content: string, sectionId: SectionId): string {
  const section = buildResearchDigestSections(content).find((item) => item.id === sectionId);
  const body = section?.body?.trim();
  if (body) return body;
  return section?.items.join("\n").trim() ?? "";
}

function buildSectionMaterial(partials: string[], section: SectionMergeConfig): string {
  return partials
    .map((partial, index) => {
      const body = extractSectionBody(partial, section.id);
      if (!body) return "";
      return `# 分块摘要 ${index + 1}\n${body}`;
    })
    .filter(Boolean)
    .join("\n\n");
}

function normalizeSectionOutput(section: SectionMergeConfig, raw: string): string {
  let body = raw.trim();
  body = body
    .replace(new RegExp(`^#{1,6}\\s*${escapeRegExp(section.title)}\\s*`, "u"), "")
    .trim();
  return `## ${section.title}\n${body || EMPTY_SECTION_TEXT}`;
}

function assembleResearchDigestContent(outputs: Map<SectionId, string>): string {
  return SECTION_MERGE_CONFIGS
    .map((section) => outputs.get(section.id) ?? `## ${section.title}\n${EMPTY_SECTION_TEXT}`)
    .join("\n\n");
}

async function mergeSections(input: {
  purpose: string;
  window: ResearchWindow;
  llmOverrides?: Partial<CallLLMOptions>;
  materialForSection: (section: SectionMergeConfig) => string;
  promptForSection: (section: SectionMergeConfig) => string;
  baseUsage?: Pick<
    MapReduceSummaryResult,
    "model" | "provider" | "inputTokens" | "outputTokens" | "cost" | "latencyMs" | "chunkCount"
  >;
  timeoutMs?: number;
  temperature?: number;
  sectionConcurrency?: number;
}): Promise<ResearchDigestSectionedResult> {
  const outputs = new Map<SectionId, string>();
  let inputTokens = input.baseUsage?.inputTokens ?? 0;
  let outputTokens = input.baseUsage?.outputTokens ?? 0;
  let cost = input.baseUsage?.cost ?? 0;
  let latencyMs = input.baseUsage?.latencyMs ?? 0;
  let model = input.baseUsage?.model ?? "";
  let provider = input.baseUsage?.provider ?? "";
  let sectionMergeCount = 0;
  let failed: ResearchDigestSectionedResult | null = null;
  let nextIndex = 0;
  const workerCount = Math.min(
    Math.max(1, input.sectionConcurrency ?? 2),
    SECTION_MERGE_CONFIGS.length,
  );

  async function mergeOne(section: SectionMergeConfig) {
    const material = input.materialForSection(section).trim();
    if (!material) {
      outputs.set(section.id, `## ${section.title}\n${EMPTY_SECTION_TEXT}`);
      return;
    }

    const messages: LLMMessage[] = [
      { role: "system", content: researchSectionSystemPrompt(section) },
      {
        role: "user",
        content: `${input.promptForSection(section)}\n\n${material}`,
      },
    ];
    const result = await callLLM({
      ...(input.llmOverrides ?? {}),
      messages,
      temperature: input.temperature ?? 0.25,
      maxTokens: section.maxTokens,
      timeoutMs: input.timeoutMs ?? 100_000,
      purpose: `${input.purpose}:${section.id}`,
    });
    sectionMergeCount += 1;
    latencyMs += result.latencyMs;

    if (!result.ok || !result.content.trim()) {
      const error = result.ok ? "empty_section_merge_content" : result.error;
      logWarn("research_digest", "section_merge_failed", {
        purpose: input.purpose,
        section: section.id,
        error,
        model: result.model,
        provider: result.provider,
      });
      failed = {
        ok: false,
        content: "",
        model: result.model,
        provider: result.provider,
        inputTokens,
        outputTokens,
        cost,
        latencyMs,
        chunkCount: input.baseUsage?.chunkCount ?? 0,
        sectionMergeCount,
        error,
      };
      return;
    }

    const success: SectionMergeSuccess = {
      section,
      content: normalizeSectionOutput(section, result.content),
      model: result.model,
      provider: result.provider,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      cost: result.cost,
      latencyMs: result.latencyMs,
    };
    outputs.set(success.section.id, success.content);
    inputTokens += success.inputTokens;
    outputTokens += success.outputTokens;
    cost += success.cost;
    model = success.model;
    provider = success.provider;
    logInfo("research_digest", "section_merged", {
      purpose: input.purpose,
      section: section.id,
      model: success.model,
      provider: success.provider,
      inputTokens: success.inputTokens,
      outputTokens: success.outputTokens,
      latencyMs: success.latencyMs,
    });
  }

  async function worker() {
    while (!failed) {
      const section = SECTION_MERGE_CONFIGS[nextIndex];
      nextIndex += 1;
      if (!section) return;
      await mergeOne(section);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (failed) return failed;

  return {
    ok: true,
    content: assembleResearchDigestContent(outputs),
    model,
    provider,
    inputTokens,
    outputTokens,
    cost,
    latencyMs,
    chunkCount: input.baseUsage?.chunkCount ?? 0,
    sectionMergeCount,
  };
}

export async function runSectionedResearchDigestSummary(input: {
  purpose: string;
  window: ResearchWindow;
  blocks: string[];
  llmOverrides?: Partial<CallLLMOptions>;
  chunkMaxChars?: number;
  maxChunkTokens?: number;
  chunkConcurrency?: number;
  timeoutMs?: number;
  temperature?: number;
}): Promise<ResearchDigestSectionedResult> {
  const chunked = await runChunkedSummary({
    llmOverrides: input.llmOverrides,
    purpose: input.purpose,
    systemPrompt: researchSystemPrompt(),
    chunkPrompt: researchChunkPrompt(input.window),
    blocks: input.blocks,
    chunkMaxChars: input.chunkMaxChars,
    maxChunkTokens: input.maxChunkTokens,
    chunkConcurrency: input.chunkConcurrency,
    temperature: input.temperature,
    timeoutMs: input.timeoutMs,
  });

  if (!chunked.ok) {
    return {
      ...chunked,
      sectionMergeCount: 0,
    };
  }

  return mergeSections({
    purpose: `${input.purpose}:section_merge`,
    window: input.window,
    llmOverrides: input.llmOverrides,
    baseUsage: chunked,
    timeoutMs: input.timeoutMs,
    temperature: input.temperature,
    materialForSection: (section) => buildSectionMaterial(chunked.partials, section),
    promptForSection: (section) => researchSectionMergePrompt(input.window, section),
  });
}

export async function mergeIncrementalResearchDigestBySection(input: {
  purpose: string;
  window: ResearchWindow;
  existingContent: string;
  newContent: string;
  llmOverrides?: Partial<CallLLMOptions>;
  timeoutMs?: number;
  temperature?: number;
  baseUsage?: Pick<
    MapReduceSummaryResult,
    "model" | "provider" | "inputTokens" | "outputTokens" | "cost" | "latencyMs" | "chunkCount"
  >;
}): Promise<ResearchDigestSectionedResult> {
  return mergeSections({
    purpose: input.purpose,
    window: input.window,
    llmOverrides: input.llmOverrides,
    baseUsage: input.baseUsage,
    timeoutMs: input.timeoutMs,
    temperature: input.temperature,
    materialForSection: (section) => {
      const existingBody = extractSectionBody(input.existingContent, section.id);
      const newBody = extractSectionBody(input.newContent, section.id);
      return [
        existingBody ? `# 上一版${section.title}\n${existingBody}` : "",
        newBody ? `# 新增${section.title}\n${newBody}` : "",
      ].filter(Boolean).join("\n\n");
    },
    promptForSection: (section) => researchSectionIncrementalMergePrompt(input.window, section),
  });
}
