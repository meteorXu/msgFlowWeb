import assert from "node:assert/strict";
import test from "node:test";
import {
  channelBadgesCacheKey,
  mapChannelBadge,
  mapPublicChannel,
  mapSubscribedChannel,
} from "@/lib/channel-list-service";

test("channelBadgesCacheKey keeps existing cache namespace", () => {
  assert.equal(channelBadgesCacheKey("u1"), "api:channels:badges:v1:u1");
});

test("mapPublicChannel converts latest message timestamp to ISO", () => {
  assert.deepEqual(mapPublicChannel({
    id: "c1",
    name: "Channel",
    description: null,
    icon: "icon",
    monthlyCost: 10,
    weight: 5,
    isActive: true,
    isListed: true,
    investmentStyle: null,
    latestMessageAt: new Date("2026-06-20T01:02:03Z"),
  }), {
    id: "c1",
    name: "Channel",
    description: null,
    icon: "icon",
    monthlyCost: 10,
    weight: 5,
    isActive: true,
    isListed: true,
    latestMessageAt: "2026-06-20T01:02:03.000Z",
    investmentStyle: null,
  });
});

test("mapChannelBadge marks unread only when latest message is newer than last read", () => {
  const base = {
    channelId: "c1",
    channelName: "Channel",
    channelIcon: null,
    investmentStyle: null,
    isStarred: true,
  };
  assert.equal(mapChannelBadge({
    ...base,
    lastReadAt: new Date("2026-06-20T01:00:00Z"),
    latestMessageAt: new Date("2026-06-20T01:02:03Z"),
  }).hasUnread, true);
  assert.equal(mapChannelBadge({
    ...base,
    lastReadAt: new Date("2026-06-20T01:03:00Z"),
    latestMessageAt: new Date("2026-06-20T01:02:03Z"),
  }).hasUnread, false);
  assert.equal(mapChannelBadge({
    ...base,
    lastReadAt: null,
    latestMessageAt: null,
  }).hasUnread, false);
});

test("mapSubscribedChannel adds membership fields and ISO dates", () => {
  const mapped = mapSubscribedChannel({
    channelId: "c1",
    subscribedAt: new Date("2026-06-01T00:00:00Z"),
    expiresAt: new Date("2026-07-01T00:00:00Z"),
  });

  assert.equal(mapped.channelId, "c1");
  assert.equal(mapped.subscribedAt, "2026-06-01T00:00:00.000Z");
  assert.equal(mapped.expiresAt, "2026-07-01T00:00:00.000Z");
  assert.equal(typeof mapped.membershipLabel, "string");
});
