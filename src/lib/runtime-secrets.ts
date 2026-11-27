import { deleteCache, cachedJson } from "@/lib/cache";
import { prisma } from "@/lib/db";

/**
 * 运行时密钥（MiniMax API Key / OCR 端点）。
 *
 * 为什么要放数据库：
 *   这把 key 之前只写在服务器的环境变量里（Web 容器的 env 文件 + 采集端的
 *   systemd unit）。要换一把就得改服务器、分别重启两个服务 —— 而且两边
 *   很容易只改一边，出现「Web 能调、采集端调不通」或者反过来。
 *
 *   放到 SystemSettings 之后：
 *     - 管理后台 /admin/settings 里就能改，改完立刻生效；
 *     - 采集端从 Web 拉同一份（/api/internal/settings/runtime-secrets），
 *       两边永远一致；
 *     - 环境变量仍然作为兜底 —— 数据库里没配就还用它。
 *
 * 读的时候走缓存（默认 30 秒）：OCR 每张图都要读一次 key，
 * 不能每次都打数据库。改完密钥会主动清缓存。
 */

export const MINIMAX_API_KEY_SETTING = "minimax_api_key";
export const MINIMAX_OCR_ENDPOINT_SETTING = "minimax_ocr_endpoint";

/** 直连 MiniMax 官方的 Anthropic 兼容端点（不经过任何自建代理）。 */
export const DEFAULT_MINIMAX_OCR_ENDPOINT = "https://api.minimax.cn/anthropic/v1/messages";

const CACHE_KEY = "runtime:secrets:minimax";
const CACHE_TTL_SEC = 30;

export interface RuntimeSecrets {
  /** MiniMax API Key（数据库优先，其次环境变量） */
  apiKey: string;
  /** OCR 端点（数据库优先，其次环境变量，最后官方默认） */
  endpoint: string;
  /** key 的来源：db = 后台配置，env = 环境变量，none = 都没配 */
  source: "db" | "env" | "none";
  /** 后台最后一次修改时间（没配过就是 null） */
  updatedAt: string | null;
}

async function readSetting(key: string): Promise<{ value: string; updatedAt: string } | null> {
  const row = await prisma.systemSettings.findUnique({
    where: { key },
    select: { value: true, updatedAt: true },
  });
  if (!row) return null;
  const value = String(row.value ?? "").trim();
  if (!value) return null;
  return { value, updatedAt: row.updatedAt.toISOString() };
}

async function loadRuntimeSecrets(): Promise<RuntimeSecrets> {
  let keyRow: { value: string; updatedAt: string } | null = null;
  let endpointRow: { value: string; updatedAt: string } | null = null;
  try {
    [keyRow, endpointRow] = await Promise.all([
      readSetting(MINIMAX_API_KEY_SETTING),
      readSetting(MINIMAX_OCR_ENDPOINT_SETTING),
    ]);
  } catch (error) {
    // 数据库读不到时退回环境变量，不能因为配置存储故障把整条 OCR 链路打断。
    console.error("[runtime-secrets] failed to read settings:", error);
  }

  const envKey = (process.env.MINIMAX_API_KEY ?? "").trim();
  const envEndpoint = (process.env.MINIMAX_OCR_ENDPOINT ?? "").trim();

  return {
    apiKey: keyRow?.value ?? envKey,
    // 环境变量没配时用官方默认端点 —— 不能返回空串，
    // 否则采集端拿到空端点就没处可去了。
    endpoint: endpointRow?.value || envEndpoint || DEFAULT_MINIMAX_OCR_ENDPOINT,
    source: keyRow ? "db" : envKey ? "env" : "none",
    updatedAt: keyRow?.updatedAt ?? null,
  };
}

export async function getRuntimeSecrets(): Promise<RuntimeSecrets> {
  return cachedJson(CACHE_KEY, CACHE_TTL_SEC, loadRuntimeSecrets);
}

/** 只取 key —— OCR 与 LLM 调用都走它。 */
export async function getMinimaxApiKey(): Promise<string> {
  const secrets = await getRuntimeSecrets();
  return secrets.apiKey;
}

/** 只取 OCR 端点。 */
export async function getMinimaxOcrEndpoint(): Promise<string> {
  const secrets = await getRuntimeSecrets();
  return secrets.endpoint;
}

/** 给管理后台看的状态：只回掩码，不回明文。 */
export async function getRuntimeSecretStatus(): Promise<{
  configured: boolean;
  source: "db" | "env" | "none";
  masked: string | null;
  endpoint: string;
  updatedAt: string | null;
}> {
  const secrets = await getRuntimeSecrets();
  const key = secrets.apiKey;
  return {
    configured: Boolean(key),
    source: secrets.source,
    masked: key ? `${key.slice(0, 4)}…${key.slice(-4)}（长度 ${key.length}）` : null,
    endpoint: secrets.endpoint,
    updatedAt: secrets.updatedAt,
  };
}

/**
 * 写入（或清除）后台覆盖的 key / 端点。
 *
 * value 传 null / 空串 = 清除覆盖，回到环境变量。
 */
export async function saveRuntimeSecrets(input: {
  apiKey?: string | null;
  endpoint?: string | null;
}): Promise<void> {
  if (input.apiKey !== undefined) {
    const value = (input.apiKey ?? "").trim();
    if (!value) {
      await prisma.systemSettings.deleteMany({ where: { key: MINIMAX_API_KEY_SETTING } });
    } else {
      await prisma.systemSettings.upsert({
        where: { key: MINIMAX_API_KEY_SETTING },
        update: { value },
        create: { key: MINIMAX_API_KEY_SETTING, value, description: "MiniMax API Key（覆盖环境变量）" },
      });
    }
  }

  if (input.endpoint !== undefined) {
    const value = (input.endpoint ?? "").trim();
    if (!value) {
      await prisma.systemSettings.deleteMany({ where: { key: MINIMAX_OCR_ENDPOINT_SETTING } });
    } else {
      await prisma.systemSettings.upsert({
        where: { key: MINIMAX_OCR_ENDPOINT_SETTING },
        update: { value },
        create: { key: MINIMAX_OCR_ENDPOINT_SETTING, value, description: "MiniMax OCR 端点（覆盖环境变量）" },
      });
    }
  }

  await deleteCache([CACHE_KEY]);
}
