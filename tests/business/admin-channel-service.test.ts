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
