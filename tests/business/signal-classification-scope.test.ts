import assert from "node:assert/strict";
import test from "node:test";

import {
  SIGNAL_CLASSIFICATION_CHANNEL_WHERE,
  isSignalClassificationChannel,
} from "@/lib/signal-classification-scope";

test("signal classification scope excludes news and research channels", () => {
  assert.equal(
    isSignalClassificationChannel({ isActive: true, isListed: true, category: "news" }),
    false,
  );
  assert.equal(
    isSignalClassificationChannel({ isActive: true, isListed: true, category: "research" }),
    false,
  );
});

test("signal classification scope requires an active, listed KOL channel", () => {
  assert.equal(
    isSignalClassificationChannel({ isActive: false, isListed: true, category: null }),
    false,
  );
  assert.equal(
    isSignalClassificationChannel({ isActive: true, isListed: false, category: null }),
    false,
  );
  assert.equal(
    isSignalClassificationChannel({ isActive: true, isListed: true, category: null }),
    true,
  );
});

test("the shared Prisma scope contains every required condition", () => {
  assert.deepEqual(SIGNAL_CLASSIFICATION_CHANNEL_WHERE, {
    isActive: true,
    isListed: true,
    category: null,
  });
});
