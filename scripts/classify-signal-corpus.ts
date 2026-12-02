import { prisma } from "../src/lib/db";
import {
  buildChannelClassificationRunKey,
  runSignalClassification,
} from "../src/lib/signal-classification";
import { buildSignalClassificationReport } from "../src/lib/signal-classification-report";
import { SIGNAL_RULE_VERSION } from "../src/lib/trading-signal";

function option(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length) ?? fallback;
}

async function main() {
  const ruleVersion = option("rule-version", SIGNAL_RULE_VERSION);
  const channelId = option("channel-id", "").trim() || null;
  const signalContextVersion = option("signal-context-version", "").trim()
    ? Number(option("signal-context-version", ""))
    : null;
  const runKey = option(
    "run-key",
    channelId && signalContextVersion
      ? buildChannelClassificationRunKey({ channelId, signalContextVersion, ruleVersion })
      : `full-${ruleVersion}`,
  );
  const batchSize = Number(option("batch-size", "250"));
  const maxBatches = Number(option("max-batches", "1000000"));

  if (process.argv.includes("--check")) {
    console.log(JSON.stringify({
      phase: "check",
      runner: "classify-signal-corpus",
      ruleVersion,
      channelId,
      signalContextVersion,
      runKey,
      batchSize,
      maxBatches,
      databaseTouched: false,
    }));
    return;
  }

  const run = await runSignalClassification({
    runKey,
    ruleVersion,
    channelId,
    signalContextVersion,
    batchSize,
    maxBatches,
  });
  console.log(JSON.stringify({ phase: "run", ...run }));

  if (!run.completed) {
    console.log(JSON.stringify({ phase: "paused", next: `rerun --run-key=${runKey}` }));
    return;
  }

  const report = await buildSignalClassificationReport({
    ruleVersion,
    channelId,
    signalContextVersion,
    runKey,
  });
  console.log(JSON.stringify({
    phase: "snapshot",
    runKey: run.runKey,
    snapshotAt: run.snapshotAt,
    messageMaxId: run.messageMaxId,
    historyMaxId: run.historyMaxId,
  }));
  console.log(JSON.stringify({ phase: "reconciliation", ...report.reconciliation }));
  console.log(JSON.stringify({ phase: "coverage", rows: report.coverage.length, items: report.coverage }));

  if (!report.reconciliation.balanced) {
    throw new Error(`classification reconciliation failed for ${ruleVersion}`);
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
