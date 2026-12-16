import assert from "node:assert/strict";
import test from "node:test";
import {
  selectReadySignalLedgerVersion,
} from "@/lib/signal-ledger-read";

// A rule version that is still being backfilled has no rows for the live
// window, and the previous version has. Serving nothing is worse than
// serving the previous verdict, so the live window falls back - while the
// archives keep the completeness gate.
test("the current version wins once it is complete for every active channel", () => {
  const selected = selectReadySignalLedgerVersion(
    [
      { ruleVersion: "current-rules", completedChannels: 4 },
      { ruleVersion: "older", completedChannels: 4 },
    ],
    4,
    "current-rules",
  );
  assert.equal(selected.ruleVersion, "current-rules");
  assert.equal(selected.current, true);
  assert.equal(selected.ready, true);
});

test("a version that is not complete yet leaves the fallback in place", () => {
  const selected = selectReadySignalLedgerVersion(
    [
      { ruleVersion: "current-rules", completedChannels: 2 },
      { ruleVersion: "older", completedChannels: 4 },
    ],
    4,
    "current-rules",
  );
  assert.equal(selected.ruleVersion, "older");
  assert.equal(selected.current, false);
  assert.equal(selected.ready, true);
});
