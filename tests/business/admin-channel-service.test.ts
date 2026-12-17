import assert from "node:assert/strict";
import test from "node:test";
import {
  AdminChannelError,
  normalizeAdminChannelInput,
  normalizeFeishuChatIds,
} from "@/lib/admin-channel-service";

test("normalizeFeishuChatIds keeps explicit structured input", () => {
  const explicit = '[{"chat_id":"oc_1","chat_group_name":"群"}]';

  assert.equal(normalizeFeishuChatIds({ feishuChatIds: ` ${explicit} ` }), explicit);
});

test("normalizeFeishuChatIds builds structured chat ids from simple fields", () => {
  assert.equal(
    normalizeFeishuChatIds({ chatId: " oc_1 ", chatGroupName: " 组名 ", name: "频道名" }),
    JSON.stringify([{ chat_id: "oc_1", chat_group_name: "组名" }]),
  );
});

test("normalizeAdminChannelInput forces research channels unlisted", () => {
  const data = normalizeAdminChannelInput({
    name: "智库",
    chatId: "oc_1",
    category: "research",
    isListed: true,
  }, "create");

  assert.equal(data.category, "research");
  assert.equal(data.isListed, false);
});

test("normalizeAdminChannelInput keeps update defaults compatible with previous route", () => {
  const data = normalizeAdminChannelInput({
    name: "频道",
    chatId: "oc_1",
  }, "update");

  assert.equal(data.monthlyCost, 10);
  assert.equal(data.weight, 5);
  assert.equal(data.isActive, true);
  assert.equal(data.ocrEnabled, true);
});

test("normalizeAdminChannelInput rejects missing name or chat ids", () => {
  assert.throws(
    () => normalizeAdminChannelInput({ name: "", chatId: "" }, "create"),
    (error) => error instanceof AdminChannelError && error.code === "VALIDATION",
  );
});
test('normalizeAdminChannelInput trims KOL nickname and stores empty as null', () => {
  const custom = normalizeAdminChannelInput({
    name: '财经安妮',
    chatId: 'oc_1',
    kolNickname: '  全英格尔  ',
  }, 'create');
  assert.equal(custom.kolNickname, '全英格尔');

  const fallback = normalizeAdminChannelInput({
    name: '财经安妮',
    chatId: 'oc_1',
    kolNickname: '   ',
  }, 'create');
  assert.equal(fallback.kolNickname, null);
});

test("normalizeAdminChannelInput defaults trading signals on for KOL channels", () => {
  const data = normalizeAdminChannelInput({ name: "频道", chatId: "oc_1" }, "create");
  assert.equal(data.signalsEnabled, true);

  const off = normalizeAdminChannelInput(
    { name: "频道", chatId: "oc_1", signalsEnabled: false },
    "update",
  );
  assert.equal(off.signalsEnabled, false);
});

test("research and news channels can never enable trading signals", () => {
  for (const category of ["research", "news"]) {
    const data = normalizeAdminChannelInput(
      { name: "频道", chatId: "oc_1", category, signalsEnabled: true },
      "create",
    );
    assert.equal(data.signalsEnabled, false, `${category} should not trade`);
  }
});
