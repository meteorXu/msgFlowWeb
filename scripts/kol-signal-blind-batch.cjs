/**
 * 造一批「盲标」样本：只给原文，不给规则结论。
 *
 * 分成两半，因为两件事要分开量：
 *   正样本（规则判了买卖/计划/复盘/仓位/关注/板/研报）—— 量 precision，看噪音入账。
 *   负样本（规则判 none）—— 量漏判，看真信号被丢。
 *
 * 用法：node scripts/kol-signal-blind-batch.cjs [正样本数] [负样本数]
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const IN = process.env.IN || "E:/msgflow/msgFlowWeb/docs/kol-signal-pool/sample-pool.scored.csv";
const DIR = process.env.DIR || "E:/msgflow/msgFlowWeb/docs/kol-signal-pool";
const N_POS = Number(process.argv[2] || 100);
const N_NEG = Number(process.argv[3] || 60);

function parseCsv(text) {
  const rows = []; let cur = [], field = "", inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) { if (ch === '"') { if (text[i+1] === '"') { field += '"'; i++; } else inQ = false; } else field += ch; continue; }
    if (ch === '"') { inQ = true; continue; }
    if (ch === ',') { cur.push(field); field = ""; continue; }
    if (ch === '\n') { cur.push(field); field = ""; rows.push(cur); cur = []; continue; }
    if (ch === '\r') continue;
    field += ch;
  }
  if (field.length || cur.length) { cur.push(field); rows.push(cur); }
  return rows;
}
const csvCell = (v) => { const s = String(v == null ? "" : v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g,'""') + '"' : s; };
const h = (r) => crypto.createHash("sha1").update(r.messageId).digest("hex");

const rows = parseCsv(fs.readFileSync(IN).toString("utf8"));
const header = rows[0];
const recs = rows.slice(1).map((r) => { const o = {}; header.forEach((k,i)=>o[k]=r[i]||""); return o; });

const pos = recs.filter((r) => (r.ruleAction || "none") !== "none");
const neg = recs.filter((r) => (r.ruleAction || "none") === "none");

// 正样本按类别配额，避免全是研报
const byClass = new Map();
for (const r of pos) { const k = r.ruleAction; if (!byClass.has(k)) byClass.set(k, []); byClass.get(k).push(r); }
const classes = [...byClass.keys()].sort();
const perClass = Math.floor(N_POS / classes.length);
const chosen = [];
for (const c of classes) {
  const list = byClass.get(c).slice().sort((a, b) => h(a).localeCompare(h(b)));
  chosen.push(...list.slice(0, perClass));
}
// 余量从最大的类里补齐
let i = 0;
while (chosen.length < N_POS) {
  const c = classes[i % classes.length];
  const list = byClass.get(c).slice().sort((a, b) => h(a).localeCompare(h(b)));
  const extra = list[perClass + Math.floor(i / classes.length)];
  if (extra) {
    if (!chosen.find((x) => x.messageId === extra.messageId)) chosen.push(extra);
  }
  i++;
  if (i > 4000) break;
}

const negSorted = neg.slice().sort((a, b) => h(a).localeCompare(h(b)));
const negChosen = [];
// 负样本按频道轮转抽，别全来自一个频道
const negByChannel = new Map();
for (const r of negSorted) { if (!negByChannel.has(r.channelId)) negByChannel.set(r.channelId, []); negByChannel.get(r.channelId).push(r); }
const chans = [...negByChannel.keys()];
let round = 0;
while (negChosen.length < N_NEG && round < 50) {
  for (const c of chans) {
    const list = negByChannel.get(c);
    const r = list[round];
    if (r) negChosen.push(r);
    if (negChosen.length >= N_NEG) break;
  }
  round++;
}

const all = [...chosen, ...negChosen].sort((a, b) => h(a).localeCompare(h(b)));
const blind = ["seq,messageId,channelName,createdAt,content"];
const key = ["seq,messageId,ruleAction,ruleMatched,ruleConfidence"];
all.forEach((r, idx) => {
  const seq = idx + 1;
  blind.push([seq, r.messageId, r.channelName, r.createdAt, (r.content || "").slice(0, 450)].map(csvCell).join(","));
  key.push([seq, r.messageId, r.ruleAction, (r.ruleMatched || "").replace(/\|/g, "、"), r.ruleConfidence].map(csvCell).join(","));
});
fs.mkdirSync(DIR, { recursive: true });
fs.writeFileSync(path.join(DIR, "blind-batch.csv"), blind.join("\n") + "\n", "utf8");
fs.writeFileSync(path.join(DIR, "blind-key.csv"), key.join("\n") + "\n", "utf8");
console.log("正样本池 " + pos.length + "，按类配额 " + perClass + "/类 → 取 " + chosen.length);
console.log("负样本池 " + neg.length + "，按频道轮转 → 取 " + negChosen.length);
console.log("合计 " + all.length + " 条，盲标文件 " + path.join(DIR, "blind-batch.csv"));