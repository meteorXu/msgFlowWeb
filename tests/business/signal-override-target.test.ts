import assert from "node:assert/strict";
import test from "node:test";
import {
  SignalOverrideTargetError,
  resolveSignalOverrideTarget,
} from "@/lib/signal-override-target";

type LiveRow = { id: string; channelId: string; ingestedAt?: Date | null };
type HistoryRow = { id: string; originalMessageId: string; channelId: string; ingestedAt?: Date | null };

function fakeDb(options: {
  live?: LiveRow[];
  history?: HistoryRow[];
  overrides?: string[];
} = {}) {
  const live = options.live ?? [];
  const history = options.history ?? [];
  const overrides = new Set(options.overrides ?? []);
  return {
    message: {
      async findUnique({ where }: { where: { id: string } }) {
        return live.find((row) => row.id === where.id) ?? null;
      },
    },
    messageHistory: {
      async findUnique({ where }: { where: { id: string } | { originalMessageId: string } }) {
        if ("id" in where) return history.find((row) => row.id === where.id) ?? null;
        return history.find((row) => row.originalMessageId === where.originalMessageId) ?? null;
      },
    },
    signalOverride: {
      async deleteMany({ where }: { where: { messageId: string } }) {
        const existed = overrides.delete(where.messageId);
        return { count: existed ? 1 : 0 };
      },
    },
    overrides,
  };
}

test("a live message id is already canonical and carries its ingest anchor", async () => {
  const ingestedAt = new Date("2026-12-18T02:00:00.000Z");
  const db = fakeDb({ live: [{ id: "msg_live", channelId: "ch_1", ingestedAt }] });
  const target = await resolveSignalOverrideTarget(" msg_live ", db as never);
  assert.deepEqual(target, {
    messageId: "msg_live",
    channelId: "ch_1",
    ingestedAt,
    inputWasHistoryRow: false,
    removedStaleOverride: false,
  });
});

test("a MessageHistory primary key maps to its logical Message id", async () => {
  const db = fakeDb({
    history: [{ id: "history_1", originalMessageId: "msg_original", channelId: "ch_2" }],
  });
  const target = await resolveSignalOverrideTarget("history_1", db as never);
  assert.deepEqual(target, {
    messageId: "msg_original",
    channelId: "ch_2",
    ingestedAt: null,
    inputWasHistoryRow: true,
    removedStaleOverride: false,
  });
});

test("an archived original Message id remains addressable", async () => {
  const db = fakeDb({
    history: [{ id: "history_2", originalMessageId: "msg_archived", channelId: "ch_3" }],
  });
  const target = await resolveSignalOverrideTarget("msg_archived", db as never);
  assert.deepEqual(target, {
    messageId: "msg_archived",
    channelId: "ch_3",
    ingestedAt: null,
    inputWasHistoryRow: false,
    removedStaleOverride: false,
  });
});

test("resolving a history row removes a stale bare-history override", async () => {
  const db = fakeDb({
    history: [{ id: "history_stale", originalMessageId: "msg_canonical", channelId: "ch_4" }],
    overrides: ["history_stale"],
  });
  const target = await resolveSignalOverrideTarget("history_stale", db as never);
  assert.equal(target.removedStaleOverride, true);
  assert.equal(db.overrides.has("history_stale"), false);
});

test("a missing logical message is rejected with a typed not-found error", async () => {
  const db = fakeDb();
  await assert.rejects(
    resolveSignalOverrideTarget("missing", db as never),
    (error: unknown) => error instanceof SignalOverrideTargetError && error.code === "NOT_FOUND",
  );
});

test("an archived row with an ingest anchor exposes it as the replay boundary", async () => {
  const ingestedAt = new Date("2026-12-17T07:00:33.000Z");
  const db = fakeDb({
    history: [{ id: "history_9", originalMessageId: "msg_anchor", channelId: "ch_5", ingestedAt }],
  });
  const target = await resolveSignalOverrideTarget("msg_anchor", db as never);
  assert.equal(target.ingestedAt?.getTime(), ingestedAt.getTime());
});
