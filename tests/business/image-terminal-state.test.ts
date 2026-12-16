import assert from "node:assert/strict";
import test from "node:test";
import { shouldApplyImageStatusUpdate } from "@/lib/ingest-service";

// One picture is carried by 178324 messages. The rows whose resource is gone
// at the source say so, and a text that arrives later is a stale copy of a
// picture that was deleted. Letting the success overwrite the terminal state
// rewrote every one of those rows on every ingest, and the next ingest
// wrote them back - the site spent its memory on that fight.
test("a resource that is gone at the source is not resurrected by a later text", () => {
  assert.equal(
    shouldApplyImageStatusUpdate("resource_deleted", "success", "the ocr text"),
    false,
    "a deleted resource must not become a success again",
  );
  assert.equal(
    shouldApplyImageStatusUpdate("resource_deleted", "success", null),
    false,
    "a deleted resource must not become a success again",
  );
  // The other direction is unchanged: a row that is still waiting may take
  // the text, and a row that already has it keeps it.
  assert.equal(shouldApplyImageStatusUpdate("failed", "success", "the ocr text"), true);
  assert.equal(shouldApplyImageStatusUpdate("pending", "success", "the ocr text"), true);
  assert.equal(shouldApplyImageStatusUpdate("success", "success", "the ocr text"), false);
  assert.equal(shouldApplyImageStatusUpdate("success", "success", ""), true);
});
