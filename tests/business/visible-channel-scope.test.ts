import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(process.cwd(), "src");

function source(relative: string): string {
  return readFileSync(join(root, relative), "utf-8");
}

test("the visible channel scope is resolved with one query", () => {
  const scope = source("lib/subscription-scope.ts");
  // One query returns the ids and the names; the two thin wrappers only
  // project the result, so no caller can run the subscription query twice.
  const scopeQuery = scope.match(/prisma\.subscription\.findMany\(/g) ?? [];
  assert.equal(scopeQuery.length, 1, "the subscription query is not in one place anymore");
  assert.match(scope, /export async function getVisibleChannelScope\(/);
  assert.match(scope, /export async function getVisibleChannelIds\(/);
  assert.match(scope, /export async function getVisibleChannelNames\(/);
});

test("a caller that already resolved the scope does not resolve it again", () => {
  const intraday = source("lib/intraday-signals.ts");
  const plans = source("lib/plan-messages.ts");
  for (const [name, code] of [["intraday", intraday], ["plans", plans]] as const) {
    assert.match(
      code,
      /opts\.channelIds !== undefined/,
      `${name} ignores a channel scope the caller already resolved`,
    );
  }
});

test("the intraday and brief pages resolve the scope once", () => {
  for (const page of ["app/(main)/intraday/page.tsx", "app/(main)/brief/today/page.tsx"]) {
    const code = source(page);
    assert.match(code, /getVisibleChannelScope\(/, `${page} does not use the combined scope`);
    assert.doesNotMatch(code, /getVisibleChannelIds\(/, `${page} still resolves the ids separately`);
    assert.doesNotMatch(code, /getVisibleChannelNames\(/, `${page} still resolves the names separately`);
  }
});
