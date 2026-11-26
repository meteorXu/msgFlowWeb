/**
 * 从全量语料里做「频道 × 月份」分层抽样，产出一份**不含规则结论**的标注池。
 *
 * 纪律（见 docs/KOL_SIGNAL_TAXONOMY_PLAN_2026-11-20.md）：
 *   标注集不允许用规则结果反向生成。所以这里只抽原文，
 *   `ruleAction` 之类字段一律不带 —— 用另一个脚本按 messageId 事后 join。
 *
 * 用法：
 *   node scripts/kol-signal-sample.cjs
 *   CORPUS=path PER_STRATUM=6 OUT=path node scripts/kol-signal-sample.cjs
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const CORPUS = process.env.CORPUS || "E:/msgflow/msgflowtrading/.tmp_corpus_live.csv";
const PER_STRATUM = Number(process.env.PER_STRATUM || 6);
const OUT = process.env.OUT || "E:/msgflow/msgFlowWeb/docs/kol-signal-pool/sample-pool.csv";
const MANIFEST = OUT.replace(/\.csv$/, ".manifest.json");

// 语料正文里有 22 万条内含换行，按行切会全错，必须用 CSV 状态机。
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
  return rows;
}

function csvCell(value) {
  const s = String(value == null ? "" : value);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

const raw = fs.readFileSync(CORPUS).toString("utf8");
const rows = parseCsv(raw);
// 语料没有表头（COPY ... TO STDOUT），第一行就是数据。
const body = rows.filter((r) => r.length >= 8 && (r[7] || "").trim().length > 0);

const strata = new Map();
for (const r of body) {
  const key = r[1] + "|" + (r[5] || "").slice(0, 7);
  if (!strata.has(key)) strata.set(key, []);
  strata.get(key).push(r);
}

// 层内按 messageId 的 sha1 排序 —— 确定性、与时间无关，避免只抽到每层开头那一批。
function rank(r) {
  return crypto.createHash("sha1").update(r[0]).digest("hex");
}

const picked = [];
for (const [key, list] of strata) {
  const ordered = list.slice().sort((a, b) => rank(a).localeCompare(rank(b)));
  picked.push(...ordered.slice(0, Math.min(PER_STRATUM, ordered.length)));
}

picked.sort((a, b) => (a[5] || "").localeCompare(b[5] || ""));

fs.mkdirSync(path.dirname(OUT), { recursive: true });
const header = ["messageId", "channelId", "channelName", "category", "createdAt", "content", "label", "note"];
const lines = [header.join(",")];
for (const r of picked) {
  const content = (r[7] || "").replace(/\r?\n/g, " / ").slice(0, 800);
  lines.push([r[0], r[1], r[2], r[3], r[5], content, "", ""].map(csvCell).join(","));
}
fs.writeFileSync(OUT, lines.join("\n") + "\n", "utf8");

const manifest = {
  corpus: CORPUS,
  generatedAt: new Date().toISOString(),
  perStratum: PER_STRATUM,
  sourceMessages: body.length,
  channels: new Set(body.map((r) => r[1])).size,
  strata: strata.size,
  sampled: picked.length,
  strataCovered: new Set(picked.map((r) => r[1] + "|" + (r[5] || "").slice(0, 7))).size,
};
fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2), "utf8");

console.log(JSON.stringify(manifest, null, 2));
console.log("OUT=" + OUT);