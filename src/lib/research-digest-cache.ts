import { prisma } from "@/lib/db";
import { reportDateKey } from "@/lib/report-window";
import type { CachedResearchDigest } from "@/lib/research-digest-types";

export function researchDigestKeyForDate(d: Date = new Date()): string {
  return reportDateKey("research_digest", d);
}

export async function readResearchDigestFromCache(
  key: string,
): Promise<CachedResearchDigest | null> {
  try {
    const row = await prisma.systemSettings.findUnique({ where: { key } });
    if (!row) return null;
    const obj = JSON.parse(row.value);
    if (typeof obj?.content !== "string" || obj.content.trim().length === 0) return null;
    return obj as CachedResearchDigest;
  } catch {
    return null;
  }
}

export async function writeResearchDigestToCache(
  key: string,
  digest: CachedResearchDigest,
): Promise<void> {
  await prisma.systemSettings.upsert({
    where: { key },
    update: { value: JSON.stringify(digest) },
    create: {
      key,
      value: JSON.stringify(digest),
      description: `智库聚合 ${digest.window.endLabel} 生成`,
    },
  });
}
