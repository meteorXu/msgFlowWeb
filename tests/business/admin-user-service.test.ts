import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeAdminChannelToggles,
  vipExpiryFromAdminInput,
} from "@/lib/admin-user-service";

test("normalizeAdminChannelToggles keeps only valid toggle records", () => {
  assert.deepEqual(normalizeAdminChannelToggles([
    { channelId: "c1", subscribed: true },
    { channelId: "c2", subscribed: false },
    { channelId: "c3", subscribed: "true" },
    { subscribed: true },
    null,
  ]), [
    { channelId: "c1", subscribed: true },
    { channelId: "c2", subscribed: false },
  ]);

  assert.deepEqual(normalizeAdminChannelToggles(undefined), []);
});

test("vipExpiryFromAdminInput respects explicit dates and defaults to one year", () => {
  const now = new Date("2026-06-20T08:00:00Z");

  assert.equal(
    vipExpiryFromAdminInput("2026-12-31T00:00:00Z", now).toISOString(),
    "2026-12-31T00:00:00.000Z",
  );
  assert.equal(
    vipExpiryFromAdminInput(null, now).toISOString(),
    "2027-06-20T08:00:00.000Z",
  );
});
