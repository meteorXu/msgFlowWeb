import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { paperRebuildFloor, paperReplayStart } from "@/lib/paper-rebuild-jobs";

const DAY_MS = 86_400_000;

test("paperReplayStart clamps a 90-day rolling window to the fixed floor", () => {
  const asOf = new Date("2026-12-31T07:19:00.000Z");
  const floor = new Date("2026-12-14T16:00:00.000Z");
  // asOf - 90d is 2026-10-02, far before the floor, so the floor wins.
  assert.equal(paperReplayStart(asOf, 90, floor).getTime(), floor.getTime());
  assert.equal(paperReplayStart(asOf, 90, floor).toISOString(), "2026-12-14T16:00:00.000Z");
});

test("paperReplayStart keeps a short window that already starts after the floor", () => {
  const asOf = new Date("2026-12-31T07:19:00.000Z");
  const floor = new Date("2026-12-14T16:00:00.000Z");
  const rollingStart = new Date(asOf.getTime() - 3 * DAY_MS);
  assert.ok(rollingStart.getTime() > floor.getTime());
  assert.equal(paperReplayStart(asOf, 3, floor).getTime(), rollingStart.getTime());
});

test("paperReplayStart falls back to the rolling window when no floor is set", () => {
  const asOf = new Date("2026-12-31T07:19:00.000Z");
  assert.equal(paperRebuildFloor({}), null);
  assert.equal(
    paperReplayStart(asOf, 90, paperRebuildFloor({})).getTime(),
    asOf.getTime() - 90 * DAY_MS,
  );
  assert.equal(paperReplayStart(asOf, 90, null).getTime(), asOf.getTime() - 90 * DAY_MS);
});

test("paperReplayStart reads PAPER_REBUILD_FLOOR_ISO through paperRebuildFloor", () => {
  const asOf = new Date("2026-12-31T07:19:00.000Z");
  const floor = paperRebuildFloor({ PAPER_REBUILD_FLOOR_ISO: "2026-12-14T16:00:00.000Z" });
  assert.equal(floor?.toISOString(), "2026-12-14T16:00:00.000Z");
  assert.equal(paperReplayStart(asOf, 90, floor).getTime(), floor!.getTime());
});

test("the legacy cron route replays through paperReplayStart and echoes paperStart", () => {
  const route = readFileSync(
    join(process.cwd(), "src", "app", "api", "cron", "paper", "route.ts"),
    "utf8",
  );
  assert.match(route, /paperReplayStart\(asOf, days\)/);
  assert.doesNotMatch(route, /asOf\.getTime\(\) - days \* 86_400_000/);
  assert.match(route, /paperStart: paperStart\.toISOString\(\)/);
});
