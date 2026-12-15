import assert from "node:assert/strict";
import test from "node:test";
import { updateMessageContents } from "@/lib/ingest-service";

type Attempt = { id: string; previous: string; next: string };

/**
 * Minimal fake of the transaction client used by updateMessageContents.
 * `$queryRaw` receives a Prisma.Sql whose `values` are the flattened
 * (id, previousContent, content) triples, so the fake can apply the same
 * optimistic guard the real statement uses.
 */
function createFakeTx(store: Map<string, string>, onRead?: (reads: number) => void) {
  const attempts: Attempt[] = [];
  const state = { reads: 0 };
  const tx = {
    message: {
      findMany: async (args: { where: { id: { in: string[] } } }) => {
        state.reads += 1;
        const rows = args.where.id.in
          .filter((id) => store.has(id))
          .map((id) => ({ id, content: store.get(id) as string }));
        onRead?.(state.reads);
        return rows;
      },
    },
    $queryRaw: async (query: { values: unknown[] }) => {
      const flat = query.values as string[];
      const updated: Array<{ id: string; content: string }> = [];
      for (let index = 0; index + 2 < flat.length; index += 3) {
        const attempt: Attempt = {
          id: flat[index],
          previous: flat[index + 1],
          next: flat[index + 2],
        };
        attempts.push(attempt);
        if (store.get(attempt.id) !== attempt.previous) continue;
        store.set(attempt.id, attempt.next);
        updated.push({ id: attempt.id, content: attempt.next });
      }
      return updated;
    },
  };
  return { tx: tx as never, attempts };
}

test("message content update applies the transform to the stored content", async () => {
  const store = new Map([["msg-1", "原始正文"]]);
  const { tx, attempts } = createFakeTx(store);

  const updated = await updateMessageContents(
    tx,
    [{ id: "msg-1", transform: (current) => `${current}\nOCR文本` }],
    new Map(),
    null,
  );

  assert.equal(store.get("msg-1"), "原始正文\nOCR文本");
  assert.equal(attempts.length, 1);
  assert.equal(updated.length, 1);
  assert.equal(updated[0].content, "原始正文\nOCR文本");
});

test("message content update recomputes after losing a concurrent write race", async () => {
  const store = new Map([["msg-1", "旧内容"]]);
  // A concurrent writer commits between our read and our update.
  const { tx, attempts } = createFakeTx(store, (reads) => {
    if (reads === 1) store.set("msg-1", "并发内容");
  });

  const updated = await updateMessageContents(
    tx,
    [{ id: "msg-1", transform: (current) => `${current}\nOCR文本` }],
    new Map(),
    null,
  );

  // The optimistic guard rejects the first write; the retry recomputes the
  // content from the row as it now stands instead of dropping the OCR text.
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].previous, "旧内容");
  assert.equal(attempts[1].previous, "并发内容");
  assert.equal(store.get("msg-1"), "并发内容\nOCR文本");
  assert.equal(updated.length, 1);
});

test("message content update skips rows the transform leaves unchanged", async () => {
  const store = new Map([["msg-1", "原始正文"]]);
  const { tx, attempts } = createFakeTx(store);

  const updated = await updateMessageContents(
    tx,
    [{ id: "msg-1", transform: () => null }],
    new Map(),
    null,
  );

  assert.equal(attempts.length, 0);
  assert.equal(updated.length, 0);
  assert.equal(store.get("msg-1"), "原始正文");
});
