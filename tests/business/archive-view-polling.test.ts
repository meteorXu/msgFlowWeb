import assert from "node:assert/strict";
import test from "node:test";
import { shouldPollInVisibility, shouldPollLive } from "@/lib/archive-view";

test("the live polling follows the tab visibility", () => {
  // A hidden tab does not need fresh data: polling it spends the database on
  // a window nobody looks at.
  assert.equal(shouldPollLive(false, true), true);
  assert.equal(shouldPollLive(true, true), false, "a historical archive never changes");
  assert.equal(shouldPollLive(false, false), false, "the automatic refresh can be turned off");
  assert.equal(shouldPollInVisibility("visible", true), true);
  assert.equal(shouldPollInVisibility("hidden", true), false);
  assert.equal(shouldPollInVisibility("visible", false), false);
  assert.equal(shouldPollInVisibility("hidden", false), false);
});
