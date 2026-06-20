import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTranscriptChunkRows,
  buildTranscriptMeta,
  hashTranscriptText,
  normalizeTranscriptPayload,
} from "@/lib/audio-transcript-service";

test("normalizeTranscriptPayload trims required ids and transcript", () => {
  assert.deepEqual(normalizeTranscriptPayload({
    linkId: " link1 ",
    messageId: " msg1 ",
    transcript: " hello ",
    provider: "deepgram",
    chunks: [{ text: "a" }],
  }), {
    linkId: "link1",
    messageId: "msg1",
    transcript: "hello",
    chunks: [{ text: "a" }],
    model: null,
    provider: "deepgram",
    durationSec: null,
    sourceBytes: null,
    normalizedBytes: null,
  });

  assert.equal(normalizeTranscriptPayload({ linkId: "l", messageId: "m", transcript: " " }), null);
});

test("buildTranscriptMeta records compact transcript metrics", () => {
  const normalized = normalizeTranscriptPayload({
    linkId: "l1",
    messageId: "m1",
    transcript: "text",
    durationSec: 12,
    sourceBytes: 100,
    normalizedBytes: 80,
    chunks: [{ text: "a" }, { text: "b" }],
  });
  assert.ok(normalized);
  assert.deepEqual(JSON.parse(buildTranscriptMeta(normalized)), {
    durationSec: 12,
    sourceBytes: 100,
    normalizedBytes: 80,
    chunkCount: 2,
  });
});

test("buildTranscriptChunkRows keeps failed empty chunks and drops empty success chunks", () => {
  const normalized = normalizeTranscriptPayload({
    linkId: "l1",
    messageId: "m1",
    transcript: "text",
    model: "whisper",
    chunks: [
      { sequence: 10, startSec: 1, endSec: 2, text: " hello " },
      { text: "   " },
      { status: "failed", errorMessage: "bad" },
    ],
  });
  assert.ok(normalized);
  const now = new Date("2026-06-20T01:02:03Z");
  const rows = buildTranscriptChunkRows(normalized, now);

  assert.equal(rows.length, 2);
  assert.equal(rows[0].sequence, 10);
  assert.equal(rows[0].rawText, "hello");
  assert.equal(rows[0].status, "success");
  assert.equal(rows[0].sourceHash, hashTranscriptText(" hello "));
  assert.equal(rows[1].sequence, 2);
  assert.equal(rows[1].status, "failed");
  assert.equal(rows[1].errorMessage, "bad");
});

test("hashTranscriptText is stable sha256", () => {
  assert.equal(
    hashTranscriptText("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});
