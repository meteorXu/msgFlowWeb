/**
 * 把第一轮人工判读结果合并进盲标批次，产出可直接跑混淆矩阵的文件。
 *
 * 标签是**逐条读原文**写的，不参考 ruleAction（blind-key.csv 单独存放，判读时未打开）。
 * 这是审计者的一轮判读，仍需业务侧复核后才算正式金标；
 * 复核时只改 label 列，再重跑 `kol-signal-eval.cjs matrix`。
 */
const fs = require("fs");
const path = require("path");

const DIR = "E:/msgflow/msgFlowWeb/docs/kol-signal-pool";

// seq 1..160 的判读结果，顺序与 blind-batch.csv 一致
const LABELS = [
  "noise","board","watch","research","watch","noise","sell","noise","noise","experience",
  "noise","position","noise","noise","noise","review","board","noise","noise","watch",
  "experience","noise","noise","noise","buy","research","noise","board","watch","noise",
  "noise","research","research","research","noise","noise","buy","noise","experience","research",
  "noise","noise","noise","research","buy","noise","experience","noise","research","research",
  "sell","noise","noise","research","noise","board","experience","position","noise","research",
  "review","position","experience","buy","position","noise","research","review","experience","sell",
  "noise","experience","noise","noise","review","review","noise","noise","noise","watch",
  "buy","noise","noise","noise","sell","buy","research","sell","review","experience",
  "plan","position","research","experience","experience","review","noise","buy","noise","sell",
  "review","experience","noise","experience","plan","watch","buy","noise","noise","sell",
  "noise","noise","experience","research","sell","review","position","sell","sell","noise",
  "noise","noise","noise","sell","noise","buy","plan","noise","buy","buy",
  "experience","noise","position","experience","noise","watch","noise","watch","review","board",
  "review","watch","watch","review","experience","sell","watch","position","noise","experience",
  "watch","review","buy","watch","experience","buy","watch","research","research","review",
];

function parseCsv(text) {
  const rows = []; let cur = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i+1] === '"') { f += '"'; i++; } else q = false; } else f += c; continue; }
    if (c === '"') { q = true; continue; }
    if (c === ',') { cur.push(f); f = ""; continue; }
    if (c === '\n') { cur.push(f); f = ""; rows.push(cur); cur = []; continue; }
    if (c === '\r') continue;
    f += c;
  }
  if (f.length || cur.length) { cur.push(f); rows.push(cur); }
  return rows;
}
const csvCell = (v) => { const s = String(v == null ? "" : v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

const blind = parseCsv(fs.readFileSync(path.join(DIR, "blind-batch.csv")).toString("utf8"));
const key = parseCsv(fs.readFileSync(path.join(DIR, "blind-key.csv")).toString("utf8"));
const bh = blind[0], kh = key[0];
const bRows = blind.slice(1).filter((r) => r.length > 1).map((r) => { const o = {}; bh.forEach((k, i) => o[k] = r[i] || ""); return o; });
const kRows = key.slice(1).filter((r) => r.length > 1).map((r) => { const o = {}; kh.forEach((k, i) => o[k] = r[i] || ""); return o; });
if (bRows.length !== LABELS.length) { console.error("条数不符：" + bRows.length + " vs " + LABELS.length); process.exit(1); }
const byKey = new Map(kRows.map((k) => [k.seq, k]));

const out = ["messageId,channelId,channelName,category,createdAt,content,label,note,ruleAction,ruleMatched,ruleConfidence,ruleVersion"];
bRows.forEach((r, i) => {
  const k = byKey.get(r.seq) || {};
  if (k.messageId && k.messageId !== r.messageId) { console.error("seq " + r.seq + " messageId 不匹配"); process.exit(1); }
  out.push([
    r.messageId, "", r.channelName, "", r.createdAt, r.content,
    LABELS[i], "pass1",
    k.ruleAction || "none", k.ruleMatched || "", k.ruleConfidence || "", "2026-11-21.v2",
  ].map(csvCell).join(","));
});
const target = path.join(DIR, "blind-labeled.csv");
fs.writeFileSync(target, out.join("\n") + "\n", "utf8");
const counts = {};
for (const l of LABELS) counts[l] = (counts[l] || 0) + 1;
console.log("写入 " + target + "，" + LABELS.length + " 条");
console.log(JSON.stringify(counts, null, 2));