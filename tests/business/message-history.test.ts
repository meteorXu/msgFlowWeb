import assert from "node:assert/strict";
import test from "node:test";

import { selectArchivedMessageIdsForDeletion } from "../../src/lib/message-history";

test("keeps a re-ingested message when its feishu ID collides with old history", () => {
  const selected = ["old-message-id", "reingested-message-id"];
  const archivedOriginalIds = ["old-message-id"];

  assert.deepEqual(
    selectArchivedMessageIdsForDeletion(selected, archivedOriginalIds),
    ["old-message-id"],
  );
});

test("deletes every selected message only after matching archival rows exist", () => {
  const selected = ["message-a", "message-b"];

  assert.deepEqual(
    selectArchivedMessageIdsForDeletion(selected, ["message-b", "message-a"]),
    selected,
  );
});
