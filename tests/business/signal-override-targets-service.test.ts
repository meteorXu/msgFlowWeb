import assert from "node:assert/strict";
import test from "node:test";
import {
  OverrideTargetsError,
  getOverrideTargetCandidates,
  resolveOverrideTargets,
  resolveOverrideTargetsJson,
} from "@/lib/signal-override-targets-service";
import {
  buildOverrideSourceHash,
  type OverrideSourceSnapshot,
} from "@/lib/signal-override-source";
import {
  parseStoredOverrideTargets,
  serializeStoredOverrideTargets,
} from "@/lib/signal-overrides";

function snapshot(content: string, channelName = "测试频道"): OverrideSourceSnapshot {
  return {
    messageId: "m1",
    channelId: "ch_1",
    channelName,
    kolNickname: null,
    content,
    sourceHash: buildOverrideSourceHash({ content, ocrTexts: [], channelName, kolNickname: null }),
    fromHistory: false,
  };
}

const loader = (content: string) => async () => snapshot(content);
const missing: () => Promise<OverrideSourceSnapshot | null> = async () => null;
const contentOf = "常山继续减三分之一";

async function errorCode(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    assert.fail("expected OverrideTargetsError");
  } catch (error) {
    if (error instanceof OverrideTargetsError) return error.code;
    throw error;
  }
  return "unreachable";
}

test("service: missing source is SOURCE_NOT_FOUND", async () => {
  assert.equal(
    await errorCode(() => resolveOverrideTargets("m1", "sell", {}, missing)),
    "SOURCE_NOT_FOUND",
  );
});

test("service: non-trade kinds carry no targets and never read the source", async () => {
  for (const kind of ["plan", "review", "noise", "watch"] as const) {
    const resolved = await resolveOverrideTargets("m1", kind, { targets: [{ start: 0, end: 2, code: "000158" }] }, missing);
    assert.equal(resolved, null);
    assert.equal(await resolveOverrideTargetsJson("m1", kind, {}, missing), null);
  }
});

test("service: stale sourceHash is rejected before any choice is evaluated", async () => {
  const error = await errorCode(() =>
    resolveOverrideTargets(
      "m1",
      "sell",
      { sourceHash: "deadbeef", targets: [{ start: 0, end: 2, code: "000158" }] },
      loader(contentOf),
    ),
  );
  assert.equal(error, "SOURCE_MISMATCH");
});

test("service: trade kind with ambiguity and no choices is TARGETS_REQUIRED with occurrences", async () => {
  const source = snapshot(contentOf);
  try {
    await resolveOverrideTargets("m1", "sell", { sourceHash: source.sourceHash }, loader(contentOf));
    assert.fail("expected TARGETS_REQUIRED");
  } catch (error) {
    assert.ok(error instanceof OverrideTargetsError);
    assert.equal(error.code, "TARGETS_REQUIRED");
    const occurrences = (error.details as { occurrences?: Array<{ hintText: string }> }).occurrences;
    assert.equal(occurrences?.length, 1);
    assert.equal(occurrences?.[0].hintText, "常山");
  }
});

test("service: a partial choice is TARGETS_REQUIRED", async () => {
  const content = "常山减半，常山再减一半";
  const source = snapshot(content);
  const candidates = await getOverrideTargetCandidates("m1", "sell", loader(content));
  assert.equal(candidates.occurrences.length, 2);
  assert.equal(
    await errorCode(() =>
      resolveOverrideTargets(
        "m1",
        "sell",
        { sourceHash: source.sourceHash, targets: [{ start: 0, end: 2, code: "000158" }] },
        loader(content),
      ),
    ),
    "TARGETS_REQUIRED",
  );
});

test("service: all occurrences confirmed, server derives name/action/ratio", async () => {
  const content = "常山减半，常山继续减";
  const source = snapshot(content);
  const candidates = await getOverrideTargetCandidates("m1", "sell", loader(content));
  const targets = candidates.occurrences.map((occurrence) => ({
    start: occurrence.start,
    end: occurrence.end,
    code: "000158",
  }));
  const resolved = await resolveOverrideTargets(
    "m1",
    "sell",
    { sourceHash: source.sourceHash, targets },
    loader(content),
  );
  assert.ok(resolved);
  assert.equal(resolved.sourceHash, source.sourceHash);
  assert.deepEqual(
    resolved.targets.map((target) => [target.start, target.end, target.hintText, target.code, target.name, target.action, target.quantityRatio ?? null]),
    [
      [0, 2, "常山", "000158", "常山北明", "sell", 0.5],
      [5, 7, "常山", "000158", "常山北明", "sell", null],
    ],
  );
});

test("service: forged offsets, duplicate ranges, and unknown codes are rejected", async () => {
  const source = snapshot("常山继续减三分之一");

  const forgedOffsets = { sourceHash: source.sourceHash, targets: [{ start: 1, end: 3, code: "000158" }] };
  assert.equal(
    await errorCode(() => resolveOverrideTargets("m1", "sell", forgedOffsets, loader(contentOf))),
    "TARGETS_INVALID",
  );
  const forgedCode = { sourceHash: source.sourceHash, targets: [{ start: 0, end: 2, code: "600519" }] };
  assert.equal(
    await errorCode(() => resolveOverrideTargets("m1", "sell", forgedCode, loader(contentOf))),
    "TARGETS_INVALID",
  );
  const duplicate = {
    sourceHash: source.sourceHash,
    targets: [
      { start: 0, end: 2, code: "000158" },
      { start: 0, end: 2, code: "300255" },
    ],
  };
  assert.equal(
    await errorCode(() => resolveOverrideTargets("m1", "sell", duplicate, loader(contentOf))),
    "TARGETS_INVALID",
  );
  const overlap = {
    sourceHash: source.sourceHash,
    targets: [
      { start: 0, end: 2, code: "000158" },
      { start: 1, end: 2, code: "300255" },
    ],
  };
  assert.equal(
    await errorCode(() => resolveOverrideTargets("m1", "sell", overlap, loader(contentOf))),
    "TARGETS_INVALID",
  );
});

test("service: non-ambiguous trade message rejects forged targets and returns null on clean input", async () => {
  const clean = snapshot("绿盟科技减半");
  assert.equal(
    await resolveOverrideTargets("m1", "sell", { sourceHash: clean.sourceHash }, loader("绿盟科技减半")),
    null,
  );
  assert.equal(
    await errorCode(() =>
      resolveOverrideTargets(
        "m1",
        "sell",
        { sourceHash: clean.sourceHash, targets: [{ start: 0, end: 2, code: "300369" }] },
        loader("绿盟科技减半"),
      ),
    ),
    "TARGETS_INVALID",
  );
});

test("service: serialized targets round-trip and stay distinguishable", async () => {
  const source = snapshot(contentOf);
  const json = await resolveOverrideTargetsJson(
    "m1",
    "sell",
    { sourceHash: source.sourceHash, targets: [{ start: 0, end: 2, code: "300255" }] },
    loader(contentOf),
  );
  assert.ok(json);
  const parsed = parseStoredOverrideTargets(json);
  assert.equal(parsed?.targets[0]?.name, "常山药业");
  assert.equal(parsed?.targets[0]?.quantityRatio, 1 / 3);
  assert.equal(serializeStoredOverrideTargets(parsed), json);
  const other = parseStoredOverrideTargets(
    await resolveOverrideTargetsJson(
      "m1",
      "sell",
      { sourceHash: source.sourceHash, targets: [{ start: 0, end: 2, code: "000158" }] },
      loader(contentOf),
    ),
  );
  assert.equal(other?.targets[0]?.name, "常山北明");
  assert.notEqual(serializeStoredOverrideTargets(other), json);
});
