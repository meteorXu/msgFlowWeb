/**
 * KOL 信号分类评估工具（P3 的记账本）。
 *
 * 两个模式：
 *   score    —— 对 sample-pool.csv 跑一遍 detectTradingSignals，把规则结论写进
 *               `ruleAction` / `ruleMatched` / `ruleConfidence` / `ruleVersion`，
 *               供人工逐条对照（label 列仍然留空，人写人的）。
 *   matrix   —— 读回已标注的文件，按类别算 precision / recall / F1 与混淆矩阵。
 *
 * 纪律：
 *   - label 必须人手写，不允许用 ruleAction 回填。score 会把两列分开写并在
 *     表头里注明来源，防止混淆。
 *   - 抽样池是散点抽的，同一频道的上下文不在手里，所以这里跑出来的 recall 是
 *     **下界**（生产会带前文）。报告里必须写这句。
 *
 * 用法：
 *   node scripts/kol-signal-eval.cjs score
 *   node scripts/kol-signal-eval.cjs matrix
 */
const fs = require("fs");
const path = require("path");
require(path.join(__dirname, "register-ts-tests.cjs"));
const { detectTradingSignals, SIGNAL_RULE_VERSION, TRADING_ACTION_LABELS } = require("../src/lib/trading-signal.ts");

const IN = process.env.IN || "E:/msgflow/msgFlowWeb/docs/kol-signal-pool/sample-pool.csv";
const OUT = process.env.OUT || IN.replace(/\.csv$/, ".scored.csv");
const REPORT = process.env.REPORT || IN.replace(/\.csv$/, ".metrics.md");

function parseCsv(text) {
  const rows = [];
  let cur = [];
  let field = "";
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQ = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { inQ = true; continue; }
    if (ch === ',') { cur.push(field); field = ""; continue; }
    if (ch === '\n') { cur.push(field); field = ""; rows.push(cur); cur = []; continue; }
    if (ch === '\r') continue;
    field += ch;
  }
  if (field.length || cur.length) { cur.push(field); rows.push(cur); }
  return rows.filter((r) => r.length > 1 || (r[0] || "").length > 0);
}

function csvCell(v) {
  const s = String(v == null ? "" : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function load() {
  if (!fs.existsSync(IN)) {
    console.error("找不到输入：" + IN);
    process.exit(1);
  }
  const rows = parseCsv(fs.readFileSync(IN).toString("utf8"));
  const header = rows[0];
  const records = rows.slice(1).map((r) => {
    const o = {};
    header.forEach((h, i) => { o[h] = r[i] == null ? "" : r[i]; });
    return o;
  });
  return { header, records };
}

const KNOWN = ["buy", "sell", "plan", "review", "position", "watch", "board", "research", "experience", "noise"];

function doScore() {
  const { records } = load();
  const header = [
    "messageId", "channelId", "channelName", "category", "createdAt", "content",
    "label", "note",
    "ruleAction", "ruleMatched", "ruleConfidence", "ruleVersion",
  ];
  const out = [header.join(",")];
  const dist = new Map();
  const elapsed = Date.now();
  for (const r of records) {
    const signal = detectTradingSignals(r.content || "", {
      reference: new Date((r.createdAt || "").replace(" ", "T") + "+08:00"),
    });
    const action = signal ? signal.action : "none";
    dist.set(action, (dist.get(action) || 0) + 1);
    out.push([
      r.messageId, r.channelId, r.channelName, r.category, r.createdAt, r.content,
      r.label || "", r.note || "",
      action,
      signal ? signal.matched.join("|") : "",
      signal ? signal.confidence.toFixed(3) : "",
      signal ? signal.ruleVersion : SIGNAL_RULE_VERSION,
    ].map(csvCell).join(","));
  }
  fs.writeFileSync(OUT, out.join("\n") + "\n", "utf8");
  console.log("已打分 " + records.length + " 条 → " + OUT + "（" + (Date.now() - elapsed) + "ms）");
  console.log("\n规则分布：");
  [...dist.entries()].sort((a, b) => b[1] - a[1]).forEach(([k, v]) => {
    const label = TRADING_ACTION_LABELS[k] || "无信号";
    console.log("  " + label.padEnd(6) + " " + String(v).padStart(5) + "  (" + ((v / records.length) * 100).toFixed(1) + "%)");
  });
  const labeled = records.filter((r) => (r.label || "").trim()).length;
  console.log("\n已标注：" + labeled + " / " + records.length);
}

function doMatrix() {
  const { records } = load();
  const labeled = records.filter((r) => (r.label || "").trim());
  if (!labeled.length) {
    console.error("没有任何 label，先人工标注再跑 matrix。");
    process.exit(1);
  }
  const bad = labeled.filter((r) => !KNOWN.includes(r.label.trim()));
  if (bad.length) {
    console.error("有 " + bad.length + " 条 label 不在允许集合内，例如：" +
      bad.slice(0, 5).map((r) => r.messageId + "=" + r.label).join(", "));
    process.exit(1);
  }

  // 规则引擎从不输出 noise —— 它的「无信号」就等于噪音。
  // 所以把人工标的 noise 折算成 none，让两边同一个空格子，
  // precision / recall 才有分母，otherwise 噪音这一类永远是 0。
  const norm = (x) => (x === "noise" ? "none" : x);
  const gold = (r) => norm(r.label.trim());
  const pred = (r) => norm((r.ruleAction || "none").trim());

  const labels = KNOWN.filter((k) => k !== "noise").concat(["none"]);
  const nameOf = (c) => TRADING_ACTION_LABELS[c] || (c === "none" ? "无信号(噪音)" : c);

  const cm = new Map();
  for (const g of labels) cm.set(g, new Map(labels.map((p) => [p, 0])));
  for (const r of labeled) {
    const g = gold(r);
    const p = pred(r);
    if (!cm.has(g)) cm.set(g, new Map());
    const row = cm.get(g);
    row.set(p, (row.get(p) || 0) + 1);
  }

  const round = (x) => (Number.isFinite(x) ? (x * 100).toFixed(1) + "%" : "-");
  const lines = [];
  lines.push("# KOL 信号分类 · 混淆矩阵");
  lines.push("");
  lines.push("规则版本：`" + SIGNAL_RULE_VERSION + "`");
  lines.push("标注样本：" + labeled.length + " 条（总池 " + records.length + " 条），来源 `" + path.basename(IN) + "`。");
  lines.push("");
  lines.push("> 抽样是跨频道散点抽的，单条消息拿不到同频道前文，生产里会带前文。");
  lines.push("> 因此本表里的 recall 是**下界**，真实召回只会不低于此值。");
  lines.push("");
  lines.push("> 规则不产出 `noise`，它的「无信号」即噪音；表里已把两者合并成同一列。");
  lines.push("");
  lines.push("## 各类别指标");
  lines.push("");
  lines.push("| 类别 | 人工条数 | 规则判对 | precision | recall | F1 |");
  lines.push("|---|---|---|---|---|---|");
  const summary = [];
  for (const c of labels) {
    let tp = 0, goldTotal = 0, predTotal = 0;
    for (const g of labels) {
      const n = cm.get(g).get(c) || 0;
      predTotal += n;
      if (g === c) tp += n;
    }
    for (const p of labels) goldTotal += cm.get(c).get(p) || 0;
    const precision = predTotal ? tp / predTotal : NaN;
    const recall = goldTotal ? tp / goldTotal : NaN;
    const f1 = Number.isFinite(precision) && Number.isFinite(recall) && precision + recall > 0
      ? (2 * precision * recall) / (precision + recall) : NaN;
    summary.push({ c, goldTotal, tp, precision, recall, f1, predTotal });
    if (goldTotal === 0 && predTotal === 0) continue;
    lines.push("| " + nameOf(c) + " | " + goldTotal + " | " + tp + " | " +
      round(precision) + " | " + round(recall) + " | " + round(f1) + " |");
  }
  lines.push("");
  lines.push("## 混淆矩阵（行=人工，列=规则）");
  lines.push("");
  const shown = labels.filter((l) => {
    const goldTotal = labels.reduce((a, p) => a + (cm.get(l).get(p) || 0), 0);
    const predTotal = labels.reduce((a, g) => a + (cm.get(g).get(l) || 0), 0);
    return goldTotal > 0 || predTotal > 0;
  });
  lines.push("| 人工 ↓ / 规则 → | " + shown.map(nameOf).join(" | ") + " |");
  lines.push("|---|" + shown.map(() => "---").join("|") + "|");
  for (const g of shown) {
    lines.push("| " + nameOf(g) + " | " + shown.map((p) => String(cm.get(g).get(p) || 0)).join(" | ") + " |");
  }
  lines.push("");
  lines.push("## 判错清单（按置信度从高到低，前 40 条）");
  lines.push("");
  lines.push("> 高置信度判错 = 噪音入账；低置信度漏判 = 真信号丢失。两类都要看。");
  lines.push("");
  lines.push("| messageId | 频道 | 人工 | 规则 | 置信度 | 命中词 | 原文片段 |");
  lines.push("|---|---|---|---|---|---|---|");
  const wrong = labeled
    .filter((r) => gold(r) !== pred(r))
    .sort((a, b) => Number(b.ruleConfidence || 0) - Number(a.ruleConfidence || 0))
    .slice(0, 40);
  for (const r of wrong) {
    lines.push("| " + r.messageId + " | " + (r.channelName || "") + " | " + nameOf(gold(r)) +
      " | " + nameOf(pred(r)) +
      " | " + (r.ruleConfidence || "") + " | " + (r.ruleMatched || "").replace(/\|/g, "、") +
      " | " + (r.content || "").slice(0, 60).replace(/\|/g, "｜").replace(/\n/g, " ") + " |");
  }
  lines.push("");
  lines.push("## 复算方式");
  lines.push("");
  lines.push("```");
  lines.push("node scripts/kol-signal-eval.cjs score    # 重新跑规则");
  lines.push("node scripts/kol-signal-eval.cjs matrix   # 出这张表");
  lines.push("```");

  fs.writeFileSync(REPORT, lines.join("\n") + "\n", "utf8");
  console.log(lines.join("\n"));
  console.log("\n写入 " + REPORT);
}
const mode = (process.argv[2] || "score").trim();
if (mode === "score") doScore();
else if (mode === "matrix") doMatrix();
else { console.error("未知模式：" + mode + "（score | matrix）"); process.exit(1); }