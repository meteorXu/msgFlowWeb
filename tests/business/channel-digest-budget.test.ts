import assert from "node:assert/strict";
import test from "node:test";
import {
  selectDigestItemsByBudget,
  type DigestCandidate,
} from "@/lib/channel-digest";

function item(index: number, content = `plan-${index}`): DigestCandidate {
  return {
    id: `m${index}`,
    channelId: "ch_test",
    channel: "测试频道",
    time: `09:${String(index).padStart(2, "0")}`,
    content,
  };
}

test("超预算时保留最新的消息，而不是最早的", () => {
  const items = Array.from({ length: 20 }, (_, index) => item(index));
  // 每条 cost = 6 + 64 = 70，预算 5 条 → 350
  const picked = selectDigestItemsByBudget(items, 5 * 70 + 10);
  assert.equal(picked.length, 5);
  assert.deepEqual(
    picked.map((row) => row.id),
    ["m15", "m16", "m17", "m18", "m19"],
  );
});

test("选出来的顺序仍然是时间正序", () => {
  const items = Array.from({ length: 20 }, (_, index) => item(index));
  const picked = selectDigestItemsByBudget(items, 3 * 70 + 10);
  assert.equal(picked.length, 3);
  assert.deepEqual(
    picked.map((row) => row.id),
    ["m17", "m18", "m19"],
  );
  const times = picked.map((row) => row.time);
  assert.deepEqual(times, [...times].sort());
});

test("预算足够时一条都不丢", () => {
  const items = Array.from({ length: 12 }, (_, index) => item(index));
  const picked = selectDigestItemsByBudget(items, 1_000_000);
  assert.equal(picked.length, 12);
  assert.deepEqual(
    picked.map((row) => row.id),
    items.map((row) => row.id),
  );
});

test("单条长度按 2000 字封顶计费，长文不会被 220 字截断", () => {
  const items = [
    item(0, "a".repeat(220)),
    item(1, "b".repeat(1_800)),
    item(2, "c".repeat(5_000)),
  ];
  // costs: 220+64=284, 1800+64=1864, min(5000,2000)+64=2064
  // 4000 够 m1+m2（3928），再加 m0 就超 → 保留最近两条
  const picked = selectDigestItemsByBudget(items, 4_000);
  assert.deepEqual(
    picked.map((row) => row.id),
    ["m1", "m2"],
  );
});

test("即使第一条就超预算也要留下一条，避免整场汇总为空", () => {
  const items = [item(0, "x".repeat(3_000))];
  const picked = selectDigestItemsByBudget(items, 10);
  assert.equal(picked.length, 1);
  assert.equal(picked[0].id, "m0");
});

test("空输入返回空数组", () => {
  assert.deepEqual(selectDigestItemsByBudget([], 1_000), []);
});