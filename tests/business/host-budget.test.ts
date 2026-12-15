import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const compose = readFileSync(
  path.join(process.cwd(), "deploy", "debian", "docker-compose.yml"),
  "utf8",
);

// The host was measured on 2026-12-16: 1941 MB of RAM, and the containers
// used 490.8 MB (web), 168 MB (postgres) and 7.7 MB (redis).
const HOST_MEMORY_MB = 1941;

function memoryLimitsMb(source: string): number[] {
  return [...source.matchAll(/memory:\s*(\d+)([mg])/g)].map((match) => {
    const value = Number(match[1]);
    return match[2] === "g" ? value * 1024 : value;
  });
}

test("the memory limits of the containers fit the host", () => {
  const limits = memoryLimitsMb(compose);
  assert.ok(limits.length >= 3, "the compose file does not limit the containers");
  const total = limits.reduce((sum, value) => sum + value, 0);
  // A limit above the memory of the host is the same as no limit: the kernel
  // then picks the largest process on the host instead of stopping the
  // runaway inside its own container.
  assert.ok(
    total <= HOST_MEMORY_MB * 0.9,
    `the limits add up to ${total}MB on a host with ${HOST_MEMORY_MB}MB`,
  );
});

test("the planner is not told that the volume is a spinning disk", () => {
  const match = compose.match(/random_page_cost=([\d.]+)/);
  assert.ok(match, "random_page_cost is not set, so the default of 4 is used");
  const value = Number(match[1]);
  // 4 is the assumption of a hard disk; a cloud SSD is between 1.1 and 2.
  assert.ok(value <= 2, `random_page_cost is ${value}, which assumes a spinning disk`);
});
