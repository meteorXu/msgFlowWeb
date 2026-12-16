/**
 * The manual overrides are the ground truth of the rules: every one of them
 * is a message a human had to correct. This script puts the rules of today
 * next to those corrections and counts what they get wrong.
 *
 * The two numbers that matter:
 *
 *   - a **false trade** is a message the rules read as a buy or a sell while
 *     the human read noise, experience, a plan or a document. It is the
 *     expensive kind, because a false trade becomes an order in the
 *     simulation.
 *   - a **missed trade** is a message the human read as a buy or a sell
 *     while the rules read something else. It is the other kind of money.
 *
 * Read only, one message at a time, so the memory stays flat.
 *
 * Usage:
 *   node scripts/audit-override-verdicts.cjs --out=/tmp/override-verdicts.json
 */
const path = require("node:path");

require("ts-node").register({
  transpileOnly: true,
  compilerOptions: {
    module: "CommonJS",
    moduleResolution: "node",
    target: "ES2017",
    esModuleInterop: true,
  },
});
require("tsconfig-paths").register({
  baseUrl: path.resolve(__dirname, ".."),
  paths: { "@/*": ["src/*"] },
});

const { PrismaClient } = require("@prisma/client");
const { detectTradingSignals, SIGNAL_RULE_VERSION } = require("@/lib/trading-signal");

function option(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

const OUT = option("out", "");

function comparable(value) {
  if (!value) return "noise";
  if (value === "none" || value === "unresolved") return "noise";
  return value;
}

async function main() {
  const prisma = new PrismaClient();
  const overrides = await prisma.signalOverride.findMany({
    orderBy: { createdAt: "asc" },
    select: { id: true, messageId: true, kind: true },
  });

  const rows = [];
  const summary = {
    ruleVersion: SIGNAL_RULE_VERSION,
    total: 0,
    agree: 0,
    labelOnly: 0,
    falseOrder: 0,
    falseOrderNoise: 0,
    falseOrderLabelled: 0,
    missedTrade: 0,
    otherMismatch: 0,
    byHuman: {},
    byRule: {},
  };

  for (const override of overrides) {
    const message = await prisma.message.findUnique({
      where: { id: override.messageId },
      select: {
        id: true,
        content: true,
        createdAt: true,
        channelId: true,
        channel: { select: { name: true, kolNickname: true } },
      },
    });
    const history = message
      ? null
      : await prisma.messageHistory.findUnique({
          where: { id: override.messageId },
          select: {
            id: true,
            content: true,
            messageCreatedAt: true,
            channelId: true,
            channelName: true,
            channel: { select: { name: true, kolNickname: true } },
          },
        });
    const source = message ?? history;
    if (!source) continue;

    const channelName = message ? source.channel?.name : source.channel?.name ?? source.channelName;
    const signal = detectTradingSignals(source.content ?? "", {
      reference: message ? source.createdAt : source.messageCreatedAt,
      channelName,
      kolNickname: source.channel?.kolNickname ?? null,
    });
    const rule = comparable(signal?.action);
    const human = comparable(override.kind);

    summary.total += 1;
    summary.byHuman[human] = (summary.byHuman[human] ?? 0) + 1;
    summary.byRule[rule] = (summary.byRule[rule] ?? 0) + 1;
    const ruleIsTrade = rule === "buy" || rule === "sell";
    const humanIsTrade = human === "buy" || human === "sell";
    if (rule === human) {
      summary.agree += 1;
    } else if (ruleIsTrade && !humanIsTrade) {
      // The simulation consumes the rules, so every rule trade that the human
      // did not read as a trade becomes an order. This is the number that
      // has to fall.
      summary.falseOrder += 1;
      if (human === "noise") summary.falseOrderNoise += 1;
      else summary.falseOrderLabelled += 1;
    } else if (humanIsTrade && !ruleIsTrade) {
      summary.missedTrade += 1;
    } else if (rule === "noise" && human !== "noise") {
      // The rules say "not a signal" and the human says plan / review /
      // experience: the same meaning, a different label.
      summary.labelOnly += 1;
    } else {
      summary.otherMismatch += 1;
    }

    rows.push({
      messageId: override.messageId,
      human,
      rule,
      matched: signal?.matched ?? [],
      content: (source.content ?? "").slice(0, 160),
      channelName,
    });
  }

  console.log(JSON.stringify(summary, null, 2));
  if (OUT) {
    require("node:fs").writeFileSync(OUT, JSON.stringify(rows, null, 2));
    console.log("written", OUT, rows.length, "rows");
  }
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
