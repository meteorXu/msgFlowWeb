#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

require('./register-ts-tests.cjs');

const {
  SIGNAL_RULE_VERSION,
  detectTradingSignals,
} = require('../src/lib/trading-signal.ts');

const EXPECTED_TOTAL = 117;
const DISPUTED_INDICES = new Set([13, 27, 31, 93]);
const QUOTE = String.fromCharCode(34);

function usage(message) {
  if (message) console.error(message);
  console.error(
    'Usage: node scripts/audit-signal-overrides.cjs --input=<scored.json> --out-dir=<directory> [--expected-total=117]',
  );
  process.exit(2);
}

function parseArgs(argv) {
  const args = {};
  for (const arg of argv) {
    const match = /^--([^=]+)=(.+)$/.exec(arg);
    if (!match) usage('Invalid argument: ' + arg);
    args[match[1]] = match[2];
  }
  return args;
}

function required(args, name) {
  if (!args[name]) usage('Missing --' + name);
  return path.resolve(args[name]);
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function actionOf(signal) {
  return signal?.action ?? 'none';
}

function referenceDate(value) {
  if (!value) return undefined;
  const hasZone = /[zZ]$|[+-]\d\d:\d\d$/.test(value);
  const parsed = new Date(hasZone ? value : value + '+08:00');
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Invalid messageAt value: ' + value);
  }
  return parsed;
}

function oneLine(value, limit) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length <= limit ? text : text.slice(0, limit - 1) + '...';
}

function csvCell(value) {
  const text = value == null ? '' : String(value);
  return QUOTE + text.split(QUOTE).join(QUOTE + QUOTE) + QUOTE;
}

function countBy(rows, key) {
  const counts = new Map();
  for (const row of rows) counts.set(row[key], (counts.get(row[key]) || 0) + 1);
  return Object.fromEntries(
    [...counts.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]) )),
  );
}

function matrixBy(rows, leftKey, rightKey) {
  const matrix = {};
  for (const row of rows) {
    const key = row[leftKey] + '/' + row[rightKey];
    matrix[key] = (matrix[key] || 0) + 1;
  }
  return Object.fromEntries(
    Object.entries(matrix).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  );
}

function reasonCode(humanKind, v12Kind) {
  if (humanKind === v12Kind) return 'matched_' + humanKind;
  if (v12Kind === 'none') {
    return humanKind === 'noise' ? 'matched_noise' : 'missing_executed_fact';
  }
  if (v12Kind === 'experience') return 'method_or_point_without_execution';
  if (v12Kind === 'plan') return 'conditional_or_plan_context';
  if (v12Kind === 'research') return 'document_repost_or_sell_side_genre';
  if (v12Kind === 'position') return 'position_statement_without_new_fill';
  if (humanKind === 'noise') return 'weak_action_without_assertion';
  return 'action_scope_or_target_mismatch';
}

function convertibleRule(humanKind, v12Kind) {
  if (humanKind === v12Kind) return 'already_covered';
  if (humanKind === 'noise' && v12Kind !== 'none') return 'candidate_noise_suppression';
  if (humanKind !== 'noise' && v12Kind === 'none') return 'candidate_execution_recall';
  if (humanKind === 'plan') return 'candidate_plan_precedence';
  if (humanKind === 'experience') return 'candidate_method_precedence';
  return 'manual_review';
}

function loadAudit(inputPath, expectedTotal) {
  const buffer = fs.readFileSync(inputPath);
  const parsed = JSON.parse(buffer.toString('utf8'));
  const rows = parsed.rows ?? parsed.records;
  if (!Array.isArray(rows)) throw new Error('Input JSON must contain a rows or records array');
  const declaredTotal = parsed.total ?? parsed.summary?.total ?? rows.length;
  if (declaredTotal !== rows.length) {
    throw new Error('Declared total ' + declaredTotal + ' does not equal records ' + rows.length);
  }
  if (rows.length !== expectedTotal) {
    throw new Error('Expected ' + expectedTotal + ' records, received ' + rows.length);
  }
  const indices = new Set(rows.map((row) => Number(row.auditIndex)));
  for (let index = 1; index <= expectedTotal; index += 1) {
    if (!indices.has(index)) throw new Error('Missing auditIndex ' + index);
  }
  if (indices.size !== expectedTotal) throw new Error('auditIndex values are not unique');
  return { parsed, rows, buffer };
}

function buildRecords(rows) {
  return rows
    .map((row) => {
      const content = String(row.source?.content ?? row.content ?? '');
      const humanKind = String(row.humanKind ?? row.source?.humanKind ?? row.kind ?? 'noise');
      const v11Kind = String(row.currentRule ?? row.ruleAction ?? 'none');
      const signal = detectTradingSignals(content, {
        channelName: row.channelName,
        kolNickname: row.kolNickname,
        reference: referenceDate(row.messageAt),
      });
      const v12Kind = actionOf(signal);
      const auditIndex = Number(row.auditIndex);
      return {
        auditIndex,
        messageId: row.messageId ?? '',
        channelId: row.channelId ?? '',
        channelName: row.channelName ?? '',
        kolNickname: row.kolNickname ?? '',
        messageAt: row.messageAt ?? '',
        ingestedAt: row.ingestedAt ?? '',
        humanKind,
        v11Kind,
        v12Kind,
        matched: signal?.matched ?? [],
        confidence: signal?.confidence ?? null,
        reasonCode: reasonCode(humanKind, v12Kind),
        convertibleRule: convertibleRule(humanKind, v12Kind),
        disputed: DISPUTED_INDICES.has(auditIndex),
        excerpt: oneLine(content, 240),
      };
    })
    .sort((a, b) => a.auditIndex - b.auditIndex);
}

function writeCsv(outputPath, records) {
  const fields = [
    'auditIndex',
    'messageId',
    'channelId',
    'channelName',
    'kolNickname',
    'messageAt',
    'ingestedAt',
    'humanKind',
    'v11Kind',
    'v12Kind',
    'matched',
    'confidence',
    'reasonCode',
    'convertibleRule',
    'disputed',
    'excerpt',
  ];
  const lines = [fields.join(',')];
  for (const record of records) {
    lines.push(fields.map((field) => {
      const value = field === 'matched' ? JSON.stringify(record[field]) : record[field];
      return csvCell(value);
    }).join(','));
  }
  fs.writeFileSync(outputPath, lines.join('\n') + '\n', 'utf8');
}

function summarize(inputPath, buffer, records) {
  const v11Matches = records.filter((row) => row.v11Kind === row.humanKind).length;
  const v12Matches = records.filter((row) => row.v12Kind === row.humanKind).length;
  return {
    total: records.length,
    inputFile: path.basename(inputPath),
    inputSha256: sha256(buffer),
    ruleVersion: SIGNAL_RULE_VERSION,
    humanDistribution: countBy(records, 'humanKind'),
    v11Distribution: countBy(records, 'v11Kind'),
    v12Distribution: countBy(records, 'v12Kind'),
    v11Matches,
    v12Matches,
    netMatchedGain: v12Matches - v11Matches,
    improvedIndices: records
      .filter((row) => row.v11Kind !== row.humanKind && row.v12Kind === row.humanKind)
      .map((row) => row.auditIndex),
    regressedIndices: records
      .filter((row) => row.v11Kind === row.humanKind && row.v12Kind !== row.humanKind)
      .map((row) => row.auditIndex),
    v11ConfusionMatrix: matrixBy(records, 'v11Kind', 'humanKind'),
    v12ConfusionMatrix: matrixBy(records, 'v12Kind', 'humanKind'),
    v11ToV12Matrix: matrixBy(records, 'v11Kind', 'v12Kind'),
    reasonDistribution: countBy(records, 'reasonCode'),
    disputedIndices: records.filter((row) => row.disputed).map((row) => row.auditIndex),
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const inputPath = required(args, 'input');
  const outputDir = required(args, 'out-dir');
  const expectedTotal = Number(args['expected-total'] || EXPECTED_TOTAL);
  if (!Number.isInteger(expectedTotal) || expectedTotal < 1) {
    usage('--expected-total must be a positive integer');
  }

  const { parsed, rows, buffer } = loadAudit(inputPath, expectedTotal);
  const records = buildRecords(rows);
  const summary = summarize(inputPath, buffer, records);
  const sourceByIndex = new Map(
    rows.map((row) => [Number(row.auditIndex), row]),
  );

  fs.mkdirSync(outputDir, { recursive: true });
  writeCsv(path.join(outputDir, 'overrides.csv'), records);
  fs.writeFileSync(
    path.join(outputDir, 'override-records.json'),
    JSON.stringify({
      generatedAt: new Date().toISOString(),
      sourceGeneratedAt: parsed.generatedAt ?? null,
      expectedTotal,
      summary,
      records: records.map((record) => ({
        ...record,
        source: sourceByIndex.get(record.auditIndex),
      })),
    }, null, 2) + '\n',
    'utf8',
  );

  console.log(JSON.stringify(summary, null, 2));
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exit(1);
}
