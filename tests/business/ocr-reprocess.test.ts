import assert from "node:assert/strict";
import test from "node:test";
import {
  boundedOcrFailureEventScanLimit,
  buildOcrFailureEventHash,
  isTerminalOcrFailureEventStatus,
  splitFailedImageKey,
} from "@/lib/admin-ocr-reprocess";

test("OCR failure scans remain bounded while overfetching enough events to group images", () => {
  assert.equal(boundedOcrFailureEventScanLimit(1), 100);
  assert.equal(boundedOcrFailureEventScanLimit(200), 1_000);
  assert.equal(boundedOcrFailureEventScanLimit(500), 1_000);
});

test("splitFailedImageKey keeps parent image and segment suffix", () => {
  assert.deepEqual(
    splitFailedImageKey("img_v3_02149_ed649a25-d980-408a-8a19-58d18679683g#seg6"),
    {
      rootImageKey: "img_v3_02149_ed649a25-d980-408a-8a19-58d18679683g",
      failedImageKey: "img_v3_02149_ed649a25-d980-408a-8a19-58d18679683g#seg6",
      segmentKey: "seg6",
    },
  );
  assert.deepEqual(
    splitFailedImageKey("img_v3_plain"),
    { rootImageKey: "img_v3_plain", failedImageKey: "img_v3_plain", segmentKey: null },
  );
});

test("buildOcrFailureEventHash is stable for same failure payload", () => {
  const occurredAt = new Date("2026-08-06T00:22:37+08:00");
  const hash1 = buildOcrFailureEventHash({
    occurredAt,
    failedImageKey: "img#boundary3",
    stage: "primary",
    provider: "siliconflow",
    status: "retry_split",
    errorCode: null,
    fallbackReason: "truncated_retry_split",
    accountName: "sf-1",
  });
  const hash2 = buildOcrFailureEventHash({
    occurredAt,
    failedImageKey: "img#boundary3",
    stage: "primary",
    provider: "siliconflow",
    status: "retry_split",
    errorCode: null,
    fallbackReason: "truncated_retry_split",
    accountName: "sf-1",
  });

  assert.equal(hash1, hash2);
});

test("the same failure is the same row, whatever time it was seen", () => {
  // The hash used to carry the timestamp, so every attempt of the same
  // broken picture wrote a new row: 79846 rows for one deleted image key.
  const hash1 = buildOcrFailureEventHash({
    occurredAt: new Date("2026-08-06T00:22:37+08:00"),
    failedImageKey: "img#boundary3",
    stage: "primary",
    provider: "siliconflow",
    status: "retry_split",
    errorCode: null,
    fallbackReason: "truncated_retry_split",
    accountName: "sf-1",
  });
  const hash2 = buildOcrFailureEventHash({
    occurredAt: new Date("2026-12-16T14:59:59+08:00"),
    failedImageKey: "img#boundary3",
    stage: "primary",
    provider: "siliconflow",
    status: "retry_split",
    errorCode: null,
    fallbackReason: "truncated_retry_split",
    accountName: "sf-1",
  });

  assert.equal(hash1, hash2);

  // A different failure is a different row.
  const other = buildOcrFailureEventHash({
    occurredAt: new Date("2026-08-06T00:22:37+08:00"),
    failedImageKey: "img#boundary3",
    stage: "primary",
    provider: "siliconflow",
    status: "error",
    errorCode: null,
    fallbackReason: "truncated_retry_split",
    accountName: "sf-1",
  });
  assert.notEqual(hash1, other);
});

test("isTerminalOcrFailureEventStatus only keeps terminal OCR failures", () => {
  assert.equal(isTerminalOcrFailureEventStatus("error"), true);
  assert.equal(isTerminalOcrFailureEventStatus("failed"), true);
  assert.equal(isTerminalOcrFailureEventStatus("retry_split"), false);
  assert.equal(isTerminalOcrFailureEventStatus("deferred"), false);
  assert.equal(isTerminalOcrFailureEventStatus("incomplete"), false);
});
