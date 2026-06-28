import assert from "node:assert/strict";
import test from "node:test";
import { computeBriefWindow } from "@/lib/brief-window";

test("computeBriefWindow uses current time before 09:30 Beijing", () => {
  const window = computeBriefWindow(new Date("2026-06-26T01:10:00.000Z"));

  assert.equal(window.startLabel, "2026-06-25 18:00");
  assert.equal(window.endLabel, "2026-06-26 09:10");
});

test("computeBriefWindow caps current time at 09:30 Beijing", () => {
  const window = computeBriefWindow(new Date("2026-06-26T02:00:00.000Z"));

  assert.equal(window.startLabel, "2026-06-25 18:00");
  assert.equal(window.endLabel, "2026-06-26 09:30");
});
