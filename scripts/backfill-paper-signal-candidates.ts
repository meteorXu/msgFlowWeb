import { backfillPaperSignalCandidates } from "../src/lib/paper-signal-candidates-backfill";

/**
 * 按日期范围回填规则买卖候选到 PaperSignalCandidate（#130）。
 *
 * 只读既有数据，只写新表，幂等可重复执行。
 *
 * 用法：
 *   node -r ./scripts/register-ts-cli.cjs scripts/backfill-paper-signal-candidates.ts \
 *     --from=2026-12-15 --to=2026-12-29 [--channel-id=<id>] [--rule-version=<v>] [--dry-run]
 *
 * 写库前会打印目标库 host；--dry-run 只统计不写。
 */

function option(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function maskDatabaseUrl(url: string | undefined): string {
  if (!url) return "(未设置 DATABASE_URL)";
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.username}:***@${parsed.host}${parsed.pathname}`;
  } catch {
    return "(无法解析 DATABASE_URL)";
  }
}

async function main() {
  const from = option("from");
  const to = option("to");
  if (!from || !to) {
    console.error("必须提供 --from=YYYY-MM-DD 与 --to=YYYY-MM-DD（北京时间）");
    process.exitCode = 1;
    return;
  }
  const channelId = option("channel-id")?.trim() || null;
  const ruleVersion = option("rule-version")?.trim() || undefined;
  const dryRun = process.argv.includes("--dry-run");

  console.log(
    JSON.stringify({
      phase: "start",
      runner: "backfill-paper-signal-candidates",
      target: maskDatabaseUrl(process.env.DATABASE_URL),
      from,
      to,
      channelId,
      ruleVersion: ruleVersion ?? "(当前规则版本)",
      dryRun,
    }),
  );

  const result = await backfillPaperSignalCandidates({
    from,
    to,
    ...(channelId ? { channelIds: [channelId] } : {}),
    ...(ruleVersion ? { ruleVersion } : {}),
    dryRun,
  });

  console.log(JSON.stringify({ phase: "done", ...result }));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});