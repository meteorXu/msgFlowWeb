/**
 * 用样本重算信号判定，看规则改动前后的分布变化。
 *
 * 样本来自 2026-11-18 15:00 → 11-19 21:33 的消息（盘中 3157 + 盘前 1469），
 * 每条带改动前的判定结果。改完规则跑一次，对比 action 分布。
 *
 * 用法：
 *   node --require ./scripts/register-ts-tests.cjs scripts/score_signal_sample.ts
 *   SAMPLE=/path/to/sample.json node --require ./scripts/register-ts-tests.cjs scripts/score_signal_sample.ts
 */
import fs from "node:fs";
import { detectTradingSignals } from "../src/lib/trading-signal";

interface SampleRow {
  mid: string;
  win: "intraday" | "plan";
  ch: string;
  t: string;
  action: string | null;
  matched: string[];
  content: string;
}

const samplePath =
  process.env.SAMPLE ?? "E:/msgflow/msgflowtrading/.tmp_win3_scored.json";

if (!fs.existsSync(samplePath)) {
  console.error(`样本不在：${samplePath}`);
  console.error("用 SAMPLE=... 指定路径");
  process.exit(1);
}

const rows = JSON.parse(fs.readFileSync(samplePath, "utf-8")) as SampleRow[];

const before = new Map<string, number>();
const after = new Map<string, number>();
const changed: Array<{ row: SampleRow; from: string | null; to: string | null }> = [];

// 生产里「前文」（同频道前面几条）是传给判定器的 ——
// 「低吸了」这种省略标的的说法靠它认标的。样本重算也要带上，否则量出来的召回偏低。
const sorted = rows.slice().sort((a, b) => a.t.localeCompare(b.t));
const contextByChannel = new Map<string, string[]>();

for (const row of sorted) {
  const from = row.action ?? "none";
  before.set(from, (before.get(from) ?? 0) + 1);

  const recent = contextByChannel.get(row.ch) ?? [];
  const signal = detectTradingSignals(row.content, {
    reference: new Date(row.t.replace(" ", "T") + "+08:00"),
    context: recent.join(String.fromCharCode(10)),
  });
  recent.unshift(row.content);
  if (recent.length > 3) recent.pop();
  contextByChannel.set(row.ch, recent);
  const to = signal?.action ?? "none";
  after.set(to, (after.get(to) ?? 0) + 1);
  if (from !== to) changed.push({ row, from, to });
}

console.log(`样本 ${rows.length} 条`);
console.log("\n=== 分布对比 ===");
const keys = Array.from(new Set([...before.keys(), ...after.keys()])).sort();
console.log("action".padEnd(12), "改前".padStart(6), "改后".padStart(6), "差".padStart(6));
for (const key of keys) {
  const b = before.get(key) ?? 0;
  const a = after.get(key) ?? 0;
  console.log(key.padEnd(12), String(b).padStart(6), String(a).padStart(6), String(a - b).padStart(6));
}

const tradeBefore = (before.get("buy") ?? 0) + (before.get("sell") ?? 0);
const tradeAfter = (after.get("buy") ?? 0) + (after.get("sell") ?? 0);
console.log(
  `\n买卖合计：改前 ${tradeBefore} → 改后 ${tradeAfter}（${tradeAfter - tradeBefore >= 0 ? "+" : ""}${tradeAfter - tradeBefore}）`,
);

console.log(`\n=== 按窗口拆分 ===`);
for (const win of ["intraday", "plan"] as const) {
  const rowsOf = rows.filter((row) => row.win === win);
  const b = new Map<string, number>();
  const a = new Map<string, number>();
  const ctx = new Map<string, string[]>();
  for (const row of rowsOf.slice().sort((x, y) => x.t.localeCompare(y.t))) {
    const from = row.action ?? "none";
    b.set(from, (b.get(from) ?? 0) + 1);
    const recent = ctx.get(row.ch) ?? [];
    const signal = detectTradingSignals(row.content, {
      reference: new Date(row.t.replace(" ", "T") + "+08:00"),
      context: recent.join(String.fromCharCode(10)),
    });
    recent.unshift(row.content);
    if (recent.length > 3) recent.pop();
    ctx.set(row.ch, recent);
    const to = signal?.action ?? "none";
    a.set(to, (a.get(to) ?? 0) + 1);
  }
  const tb = (b.get("buy") ?? 0) + (b.get("sell") ?? 0);
  const ta = (a.get("buy") ?? 0) + (a.get("sell") ?? 0);
  const pr = (b.get("plan") ?? 0) + (b.get("review") ?? 0);
  const pa = (a.get("plan") ?? 0) + (a.get("review") ?? 0);
  console.log(
    `[${win}] ${rowsOf.length} 条：买卖 ${tb} → ${ta}；` +
      `计划/复盘 ${pr} (${((pr / rowsOf.length) * 100).toFixed(1)}%) → ` +
      `${pa} (${((pa / rowsOf.length) * 100).toFixed(1)}%)；` +
      `研报 ${b.get("research") ?? 0} → ${a.get("research") ?? 0}`,
  );
}

console.log(`\n=== 判定有变化的 ${changed.length} 条（抽样 30 条）===\n`);
for (const item of changed.slice(0, 30)) {
  console.log(
    `[${item.row.win}] ${item.row.ch} ${item.from} → ${item.to} | ${item.row.content.slice(0, 60).replace(/\n/g, " / ")}`,
  );
}
