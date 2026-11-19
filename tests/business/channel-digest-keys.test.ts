import assert from "node:assert/strict";
import test from "node:test";
import {
  channelDigestKey,
  staleChannelDigestKeys,
} from "@/lib/channel-digest-keys";

test("单频道汇总的键按 类型:频道 分开", () => {
  assert.equal(
    channelDigestKey("intraday", "盘面说"),
    "channel_digest_channel:intraday:盘面说",
  );
  assert.equal(
    channelDigestKey("plan", "盘面说"),
    "channel_digest_channel:plan:盘面说",
  );
});

test("这一轮没信号的频道，旧记录要被删掉", () => {
  // 真实事故（2026-11-18）：BS小圈 11-18 没有命中信号，
  // 这一轮没写它那份，11-17 11:00 的旧记录就一直躺着，
  // 带着「4.40元低吸龙江交通」出现在 11-18 的汇总里。
  const existing = [
    channelDigestKey("intraday", "BS小圈"),
    channelDigestKey("intraday", "盘面说"),
  ];
  const current = [channelDigestKey("intraday", "盘面说")];
  assert.deepEqual(staleChannelDigestKeys(existing, current), [
    channelDigestKey("intraday", "BS小圈"),
  ]);
});

test("这一轮写过的都保留", () => {
  const keys = [
    channelDigestKey("intraday", "甲"),
    channelDigestKey("intraday", "乙"),
  ];
  assert.deepEqual(staleChannelDigestKeys(keys, keys), []);
});

test("另一种类型的记录不受影响（plan 不动 intraday）", () => {
  const existing = [
    channelDigestKey("plan", "甲"),
    channelDigestKey("intraday", "乙"),
  ];
  const current = [channelDigestKey("intraday", "乙")];
  // 调用方按类型的前缀分别取，这里只比传入的两个集合
  assert.deepEqual(staleChannelDigestKeys(existing, current), [
    channelDigestKey("plan", "甲"),
  ]);
});

test("这一场有动静但摘要失败的频道，记录要留着", () => {
  // 2026-11-19：大成路 10:30 的汇总里有，11:30 那轮摘要失败就被抹掉了。
  // 清理的口径必须是「这一场完全没动静的频道」，不是「这一轮没写成功的频道」。
  const existing = [
    channelDigestKey("intraday", "大成路"),
    channelDigestKey("intraday", "盘面说"),
  ];
  // 这一场有动静的频道（哪怕它的摘要这轮失败了）
  const active = [
    channelDigestKey("intraday", "大成路"),
    channelDigestKey("intraday", "盘面说"),
  ];
  assert.deepEqual(staleChannelDigestKeys(existing, active), []);
});
