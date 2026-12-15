import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

/**
 * Hand-written raw SQL is not checked by the TypeScript compiler, and a
 * misplaced parenthesis only shows up when PostgreSQL parses it. The ledger
 * coverage query carried one extra closing parenthesis for a day and a half:
 * every archive (intraday and plan) died with a 500 and nobody saw it because
 * the cron route swallowed the error.
 *
 * These assertions read the query sources and check that the parentheses of
 * every `$queryRaw` template balance. It is not a SQL parser, but it catches
 * the exact class of mistake that a hand-written query can hide.
 */

const LIB_DIR = path.join(process.cwd(), "src", "lib");
const QUERY_FILES = [
  "signal-ledger-read.ts",
  "signal-ledger-catchup.ts",
  "signal-classification.ts",
  "signal-overrides.ts",
  "paper-rebuild-jobs.ts",
  "wordcloud.ts",
];

function rawSqlBlocks(source: string): string[] {
  const blocks: string[] = [];
  const marker = "$queryRaw";
  let index = source.indexOf(marker);
  while (index >= 0) {
    const open = source.indexOf("`", index);
    if (open < 0) break;
    const close = source.indexOf("`", open + 1);
    if (close < 0) break;
    blocks.push(source.slice(open + 1, close));
    index = source.indexOf(marker, close);
  }
  return blocks;
}

/** Replace `${...}` placeholders so they cannot contribute stray parentheses. */
function stripPlaceholders(sql: string): string {
  return sql.replace(/\$\{[^}]*\}/g, "placeholder");
}

function unbalanced(sql: string): number {
  const text = stripPlaceholders(sql);
  let depth = 0;
  for (const char of text) {
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    if (depth < 0) return depth;
  }
  return depth;
}

test("every hand-written raw query has balanced parentheses", () => {
  let checked = 0;
  for (const file of QUERY_FILES) {
    const fullPath = path.join(LIB_DIR, file);
    if (!existsSync(fullPath)) continue;
    const source = readFileSync(fullPath, "utf8");
    for (const sql of rawSqlBlocks(source)) {
      const depth = unbalanced(sql);
      assert.equal(
        depth,
        0,
        `${file} has an unbalanced raw SQL query (depth ${depth}); ` +
          `PostgreSQL will reject it with "syntax error at or near )"`,
      );
      checked += 1;
    }
  }
  assert.ok(checked >= 5, `expected to check the ledger queries, checked ${checked}`);
});
