#!/usr/bin/env node
/**
 * Independently audit a PostgreSQL COPY CSV export of the signal corpus.
 *
 * The corpus contains quoted newlines, so line-oriented parsing is invalid.
 * This reader uses a streaming CSV state machine and fails on malformed rows,
 * duplicate source IDs, blank IDs, or caller-supplied count mismatches.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { StringDecoder } = require("node:string_decoder");

function argument(name, fallback = null) {
  const prefix = `--${name}=`;
  const value = process.argv.find((item) => item.startsWith(prefix));
  return value == null ? fallback : value.slice(prefix.length);
}

function numberArgument(name) {
  const raw = argument(name);
  if (raw == null) return null;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`invalid --${name}: ${raw}`);
  return value;
}

function readExpectedDistribution(file) {
  const groups = { classification: new Map(), sourceTable: new Map() };
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^(classification|sourceTable)\|([^|]+)\|(\d+)$/.exec(line.trim());
    if (!match) continue;
    groups[match[1]].set(match[2], Number(match[3]));
  }
  return groups;
}

function readExpectedChannelCounts(file) {
  const counts = new Map();
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const fields = line.split("|");
    if (fields.length < 3) continue;
    const channelId = fields[0].trim();
    const count = Number(fields[2]);
    if (!channelId || !Number.isSafeInteger(count) || count < 0) continue;
    counts.set(channelId, count);
  }
  return counts;
}

function compareCountMaps(label, actual, expected, samples) {
  const failures = [];
  const mismatchSamples = [];
  for (const [key, expectedCount] of expected) {
    const actualCount = actual.get(key);
    if (actualCount !== expectedCount) {
      failures.push(`${label}.${key} ${actualCount ?? "missing"} != expected ${expectedCount}`);
      if (mismatchSamples.length < samples) mismatchSamples.push({ key, actual: actualCount ?? null, expected: expectedCount });
    }
  }
  for (const [key, actualCount] of actual) {
    if (!expected.has(key)) {
      failures.push(`${label}.${key} unexpected ${actualCount}`);
      if (mismatchSamples.length < samples) mismatchSamples.push({ key, actual: actualCount, expected: null });
    }
  }
  return { failures, mismatchSamples };
}

async function auditCsv(file) {
  const hash = crypto.createHash("sha256");
  const channels = new Map();
  const classifications = new Map();
  const sourceTables = new Map();
  const seenIds = new Set();
  const duplicateIdSamples = [];
  const malformedSamples = [];
  let records = 0;
  let nonEmptyRecords = 0;
  let emptyRecords = 0;
  let embeddedNewlineRecords = 0;
  let contentChars = 0;
  let duplicateRecords = 0;
  let malformedRecords = 0;
  let minCreatedAt = null;
  let maxCreatedAt = null;
  let field = "";
  let row = [];
  let inQuotes = false;
  let quotePending = false;
  let firstCharacter = true;

  function finishRecord() {
    if (row.length === 0 && field.length === 0) return;
    row.push(field);
    field = "";
    if (row.length === 1 && row[0].trim() === "") {
      row = [];
      return;
    }
    records += 1;
    const sourceId = row[0] || "";
    const channelId = row[1] || "";
    const createdAt = row[5] || "";
    const classification = row[3] || "missing";
    const sourceTable = row[4] || "missing";
    const content = row[7] || "";

    if (row.length !== 8 || !sourceId.trim() || !channelId.trim()) {
      malformedRecords += 1;
      if (malformedSamples.length < 5) {
        malformedSamples.push({ record: records, fields: row.length, sourceId, channelId });
      }
    }
    if (sourceId) {
      if (seenIds.has(sourceId)) {
        duplicateRecords += 1;
        if (duplicateIdSamples.length < 5) duplicateIdSamples.push(sourceId);
      } else {
        seenIds.add(sourceId);
      }
    }
    channels.set(channelId, (channels.get(channelId) || 0) + 1);
    classifications.set(classification, (classifications.get(classification) || 0) + 1);
    sourceTables.set(sourceTable, (sourceTables.get(sourceTable) || 0) + 1);
    if (content.trim()) nonEmptyRecords += 1;
    else emptyRecords += 1;
    if (content.includes("\n") || content.includes("\r")) embeddedNewlineRecords += 1;
    contentChars += content.length;
    if (createdAt) {
      if (minCreatedAt == null || createdAt < minCreatedAt) minCreatedAt = createdAt;
      if (maxCreatedAt == null || createdAt > maxCreatedAt) maxCreatedAt = createdAt;
    }
    row = [];
  }

  function consume(character) {
    if (firstCharacter) {
      firstCharacter = false;
      if (character === "\uFEFF") return;
    }

    if (quotePending) {
      quotePending = false;
      if (character === "\"") {
        field += "\"";
        return;
      }
      inQuotes = false;
    }

    if (inQuotes) {
      if (character === "\"") quotePending = true;
      else field += character;
      return;
    }

    if (character === "\"") {
      inQuotes = true;
      return;
    }
    if (character === ",") {
      row.push(field);
      field = "";
      return;
    }
    if (character === "\n") {
      finishRecord();
      return;
    }
    if (character === "\r") return;
    field += character;
  }

  const stream = fs.createReadStream(file, { highWaterMark: 64 * 1024 });
  // Decode across chunk boundaries. A UTF-8 code point can be split between
  // two buffers; decoding each buffer independently would corrupt Chinese
  // text and make the content audit unreliable.
  const decoder = new StringDecoder("utf8");
  for await (const buffer of stream) {
    hash.update(buffer);
    const text = decoder.write(buffer);
    for (const character of text) consume(character);
  }
  for (const character of decoder.end()) consume(character);
  if (inQuotes && !quotePending) throw new Error("CSV ended inside a quoted field");
  quotePending = false;
  finishRecord();

  const expectedRecords = numberArgument("expected-records");
  const expectedChannels = numberArgument("expected-channels");
  const expectedNonEmpty = numberArgument("expected-nonempty");
  const expectedEmpty = numberArgument("expected-empty");
  const failures = [];
  if (malformedRecords > 0) failures.push(`malformed records: ${malformedRecords}`);
  if (duplicateRecords > 0) failures.push(`duplicate source IDs: ${duplicateRecords}`);
  if (expectedRecords != null && records !== expectedRecords) {
    failures.push(`records ${records} != expected ${expectedRecords}`);
  }
  if (expectedChannels != null && channels.size !== expectedChannels) {
    failures.push(`channels ${channels.size} != expected ${expectedChannels}`);
  }
  if (expectedNonEmpty != null && nonEmptyRecords !== expectedNonEmpty) {
    failures.push(`non-empty ${nonEmptyRecords} != expected ${expectedNonEmpty}`);
  }
  if (expectedEmpty != null && emptyRecords !== expectedEmpty) {
    failures.push(`empty ${emptyRecords} != expected ${expectedEmpty}`);
  }
  if ((classifications.get("missing") || 0) > 0) {
    failures.push(`missing classification records: ${classifications.get("missing")}`);
  }

  const expectedChannelRowsFile = argument("expected-channel-rows");
  let channelCountComparison = null;
  if (expectedChannelRowsFile != null) {
    const expected = readExpectedChannelCounts(path.resolve(expectedChannelRowsFile));
    channelCountComparison = compareCountMaps("channels", channels, expected, 10);
    failures.push(...channelCountComparison.failures);
  }

  const expectedDistributionFile = argument("expected-distribution");
  let distributionComparison = null;
  if (expectedDistributionFile != null) {
    const expected = readExpectedDistribution(path.resolve(expectedDistributionFile));
    const classification = compareCountMaps("classification", classifications, expected.classification, 10);
    const sourceTable = compareCountMaps("sourceTable", sourceTables, expected.sourceTable, 10);
    distributionComparison = {
      classificationMismatchSamples: classification.mismatchSamples,
      sourceTableMismatchSamples: sourceTable.mismatchSamples,
    };
    failures.push(...classification.failures, ...sourceTable.failures);
  }

  return {
    file,
    sha256: hash.digest("hex"),
    parser: "streaming_csv_state_machine",
    records,
    uniqueSourceIds: seenIds.size,
    channels: channels.size,
    nonEmptyRecords,
    emptyRecords,
    embeddedNewlineRecords,
    contentChars,
    missingClassificationRecords: classifications.get("missing") || 0,
    duplicateRecords,
    duplicateIdSamples,
    malformedRecords,
    malformedSamples,
    minCreatedAt,
    maxCreatedAt,
    channelCounts: [...channels.entries()]
      .map(([channelId, count]) => ({ channelId, count }))
      .sort((a, b) => b.count - a.count || a.channelId.localeCompare(b.channelId)),
    classificationCounts: [...classifications.entries()]
      .map(([classification, count]) => ({ classification, count }))
      .sort((a, b) => a.classification.localeCompare(b.classification)),
    sourceTableCounts: [...sourceTables.entries()]
      .map(([sourceTable, count]) => ({ sourceTable, count }))
      .sort((a, b) => a.sourceTable.localeCompare(b.sourceTable)),
    expectedComparisons: {
      channelRows: channelCountComparison == null ? null : { mismatchSamples: channelCountComparison.mismatchSamples },
      distribution: distributionComparison,
    },
    failures,
    ok: failures.length === 0,
  };
}

async function main() {
  const file = argument("file");
  if (!file) throw new Error("usage: node scripts/audit-signal-corpus.cjs --file=corpus.csv");
  const report = await auditCsv(path.resolve(file));
  const output = argument("out");
  if (output) fs.writeFileSync(path.resolve(output), JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exitCode = 1;
});
