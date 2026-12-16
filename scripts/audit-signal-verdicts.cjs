/**
 * 找出"判定可疑"的消息，而不是逐条读几千条。
 *
 * 两条互相独立的证据不一致时，才值得人看一眼：
 *
 *   1. 标题行说了体裁（早点/盘中/收盘/复盘/问题解答/教学逻辑），
 *      判定却是另一种体裁。
 *   2. 正文里是本人已执行的动作（我低吸了/我减仓了），判定却没有买卖。
 *   3. 判定是买卖，但整条消息里没有标的 —— 这类会凭空生成模拟盘订单。
 *   4. 正文里有体裁词（复盘/早点/盘前/盘中），判定却是买卖。
 *   5. 判定是买卖，但唯一的证据出现在券商界面截图里。
 *
 * 只读，按批次流式处理：内存是平的，生产库不受影响。
 *
 * 用法：
 *   node scripts/audit-signal-verdicts.cjs --user=103451559@qq.com --days=2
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
const { detectTradingSignals } = require("@/lib/trading-signal");
const { hasStockReference } = require("@/lib/stock-names");

function option(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

const DAYS = Number(option("days", "2"));
const USER = option("user", "");
const BATCH = Number(option("batch", "400"));
const OUT = option("out", "/tmp/audit-verdicts.jsonl");

const GENRE_RULES = [
  { pattern: /早点|盘前几句话|早盘计划|开盘前|盘前/, genre: "plan" },
  { pattern: /模拟盘教学逻辑|教学逻辑/, genre: "plan" },
  { pattern: /上午盘中|下午盘中|盘中|中午几句话/, genre: "experience" },
  { pattern: /收盘几句话|收盘|复盘总结|复盘汇总|复盘/, genre: "review" },
  { pattern: /问题解答|会议纪要|纪要/, genre: "research" },
];

const FIRST_PERSON_TRADE =
  /我(?:今天|早盘|盘中|尾盘|刚才|已经)?(?:买了|卖了|低吸了|加仓了|减仓了|清仓了|止盈了|止损了|割肉了|上车了|下车了|买了点|卖了点)/;

const BROKER_UI = ["买1", "卖1", "撤单", "全仓", "持仓(F6)", "成交(F7)", "委托(F8)"];

function titleGenre(content) {
  const line = (content.split("\n")[0] || "").trim();
  if (!line) return null;
  if (!line.includes("《") && !line.includes("【") && !/-+$/.test(line)) return null;
  for (const rule of GENRE_RULES) {
    const match = line.match(rule.pattern);
    if (match) return { genre: rule.genre, term: match[0] };
  }
  return null;
}

function bodyGenre(content) {
  for (const rule of GENRE_RULES) {
    const match = content.match(rule.pattern);
    if (match) return { genre: rule.genre, term: match[0] };
  }
  return null;
}

async function main() {
  const prisma = new PrismaClient();
  const since = new Date(Date.now() - DAYS * 86400_000);
  const channels = await prisma.channel.findMany({
    where: {
      category: null,
      isActive: true,
      ...(USER ? { subscriptions: { some: { user: { email: USER } } } } : {}),
    },
    select: { id: true, name: true, kolNickname: true },
    orderBy: { name: "asc" },
  });
  console.log(JSON.stringify({ channels: channels.length, since: since.toISOString() }));

  const fs = require("node:fs");
  const out = fs.createWriteStream(OUT, { flags: "w" });
  const summary = new Map();
  let scanned = 0;
  let flagged = 0;

  for (const channel of channels) {
    let cursor = since;
    for (;;) {
      const rows = await prisma.message.findMany({
        where: { channelId: channel.id, createdAt: { gt: cursor } },
        orderBy: { createdAt: "asc" },
        take: BATCH,
        select: { id: true, createdAt: true, content: true, channelId: true },
      });
      if (rows.length === 0) break;
      for (const row of rows) {
        scanned += 1;
        const signal = detectTradingSignals(row.content, {
          reference: row.createdAt,
          channelName: channel.name,
          kolNickname: channel.kolNickname,
        });
        const action = signal?.action ?? "unresolved";
        const flags = [];

        const title = titleGenre(row.content);
        if (title && action !== title.genre) {
          flags.push(`title says ${title.genre} (${title.term}) but the verdict is ${action}`);
        }
        if (FIRST_PERSON_TRADE.test(row.content) && action !== "buy" && action !== "sell") {
          flags.push(`a first person trade is stated but the verdict is ${action}`);
        }
        if ((action === "buy" || action === "sell") && !hasStockReference(row.content, "")) {
          flags.push(`the verdict is a trade but no target is named`);
        }
        const body = bodyGenre(row.content);
        if (body && (action === "buy" || action === "sell")) {
          flags.push(`the body speaks about ${body.genre} (${body.term}) but the verdict is a trade`);
        }
        if ((action === "buy" || action === "sell") && BROKER_UI.some((marker) => row.content.includes(marker))) {
          flags.push(`the only evidence is inside a broker screen`);
        }

        if (flags.length > 0) {
          flagged += 1;
          const key = `${channel.name}|${action}`;
          summary.set(key, (summary.get(key) || 0) + 1);
          out.write(JSON.stringify({
            channel: channel.name,
            at: row.createdAt.toISOString(),
            id: row.id,
            verdict: action,
            matched: signal?.matched ?? [],
            flags,
            head: row.content.split("\n")[0].slice(0, 80),
          }) + "\n");
        }
        cursor = row.createdAt;
      }
      if (rows.length < BATCH) break;
      // let the production workload breathe between the batches
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  out.end();
  console.log(JSON.stringify({ scanned, flagged, summary: [...summary.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40) }, null, 1));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
