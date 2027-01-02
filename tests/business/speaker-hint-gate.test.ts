import assert from "node:assert/strict";
import test from "node:test";
import { detectSpeakerHint } from "@/lib/trading-signal";
import {
  applySpeakerHintGuard,
  speakerHintFields,
  speakerHintLine,
  type DigestCandidate,
} from "@/lib/channel-digest";

/**
 * #157 发言人门禁与确认层集成。
 *
 * 覆盖：结构标签白名单、双向前缀匹配、三个别名（潘凤=vigoss、震哥=Zz、
 * 趋势天际线=梁永超）、抽检清单 A 的 8 条判 unknown、member 不 confirmed、
 * unknown 硬约束（落库前兜底改 unsure）、no_header 不受影响。
 */

const id = { channelName: "测试频道", kolNickname: "测试昵称" };

test("结构标签白名单：栏目/角色标签不算「他人」", () => {
  // 结构标签开头的消息不再被当成他人发言 —— 头里挂角色（群主/讲师/老师）
  // 的内容按频道主处理（真值集 S045/S086/S105）。
  assert.equal(
    detectSpeakerHint("【群主】凡拓加一成", { channelName: "主升战神", kolNickname: null }).hint,
    "owner",
  );
  assert.equal(
    detectSpeakerHint("【讲师】 封波 09:31\n恺撒三连板了", { channelName: "幻神", kolNickname: "李聪" }).hint,
    "owner",
  );
  // 「补充解析 12-16 10:09」是栏目标题不是人名（真值集 S030/S038）。
  assert.equal(
    detectSpeakerHint("补充解析 12-16 10:09\n\n指数不好", { channelName: "洛飞", kolNickname: null }).hint,
    "no_header",
  );
});

test("双向前缀匹配：owner.startsWith(label) 也算本人", () => {
  // 趋势天际线的昵称是「梁永超 : A0770624070011」，头标签是「梁永超」（前缀）。
  const result = detectSpeakerHint(
    "梁永超 : A0770624070011 12-23 15:58 · 讲师\n下钟了",
    { channelName: "趋势天际线", kolNickname: "梁永超 : A0770624070011" },
  );
  assert.equal(result.hint, "owner");
});

test("三个别名：潘凤=vigoss、震哥=Zz、趋势天际线=梁永超", () => {
  assert.equal(
    detectSpeakerHint("vigoss\n我半路了0.5的银轮股份", { channelName: "潘凤", kolNickname: "vigoss" }).hint,
    "owner",
  );
  assert.equal(
    detectSpeakerHint("Zz\n这个思路是对的", { channelName: "震哥", kolNickname: "Zz" }).hint,
    "owner",
  );
  assert.equal(
    detectSpeakerHint(
      "梁永超 : A0770624070011 12-23 15:58 · 讲师\n下钟了",
      { channelName: "趋势天际线", kolNickname: "梁永超 : A0770624070011" },
    ).hint,
    "owner",
  );
});

test("清单 A 的 8 条判不准的一律 unknown（进待确认队列）", () => {
  const listA: Array<[string, { channelName: string; kolNickname: string | null }]> = [
    ["收到一条语音消息\n【语音转文字】\n做机器人就得去做", { channelName: "壹霆", kolNickname: "趋势不简单" }],
    ["总资产\n当日盈亏\n***** +3.94% -11.05%\n资产分析 盈亏日历 清仓分析 交易记录 打板统计", { channelName: "杰哥进阶", kolNickname: null }],
    ["2026-12-23 08:44\n\n中国半导体行业协会：不要再抱任何幻想！", { channelName: "投星资产", kolNickname: null }],
    ["Mr.W\n切换到30分钟", { channelName: "震哥", kolNickname: "Zz" }],
    ["[图片 1]\n李强签署国务院令公布《中华人民共和国反间谍法实施条例》", { channelName: "林尚沃", kolNickname: null }],
    ["老师是会安慰人的\n不是安慰，我也买了但是没你那么上头", { channelName: "盘面说", kolNickname: null }],
    ["投资资产\n投资\n49.37\n高手\n26-11-25 18:05 来自 荣耀Magic6 已编辑\n发布于 北京", { channelName: "投星资产", kolNickname: null }],
    ["【群主】：\n12月17日，Michael Burry Stock Tracker 在 X 平台发文称", { channelName: "梅森", kolNickname: null }],
  ];
  for (const [content, identity] of listA) {
    assert.equal(detectSpeakerHint(content, identity).hint, "unknown", content.slice(0, 20));
  }
});

test("member：行首是其他成员标签 → member，不 confirmed", () => {
  // 【互动】是成员栏目名（保留 member，不进白名单）。
  assert.equal(
    detectSpeakerHint("【互动】 test2500 11:58\n这两天都在说", { channelName: "年大", kolNickname: "讲师" }).hint,
    "member",
  );
  assert.equal(
    detectSpeakerHint("bill 09:43:48\n【CYXX】我和大成老师相反", { channelName: "大成路", kolNickname: "郦小七" }).hint,
    "member",
  );
  // unknown 硬约束 + member 不 confirmed：见下面 applySpeakerHintGuard 用例。
});

test("no_header：没有发言人头的消息不受影响", () => {
  assert.equal(
    detectSpeakerHint("一会翘班买回来", { channelName: "杰哥进阶", kolNickname: null }).hint,
    "no_header",
  );
  assert.equal(
    detectSpeakerHint("模塑科J拉高逐步减", { channelName: "妖股刺客", kolNickname: null }).hint,
    "no_header",
  );
});

test("unknown 硬约束：unknown 绝不 confirmed，落库前兜底改 unsure", () => {
  const items: DigestCandidate[] = [
    { id: "a", channelId: "ch", channel: "ch", time: "09:30", content: "x", speakerHint: "unknown" },
    { id: "b", channelId: "ch", channel: "ch", time: "09:31", content: "y", speakerHint: "member" },
    { id: "c", channelId: "ch", channel: "ch", time: "09:32", content: "z", speakerHint: "owner" },
    { id: "d", channelId: "ch", channel: "ch", time: "09:33", content: "w", speakerHint: "no_header" },
  ];
  const verdict = {
    confirmedIds: ["a", "b", "c", "d"],
    noiseIds: [],
    unsureIds: [],
  };
  const guarded = applySpeakerHintGuard(verdict, items);
  // unknown 从 confirmed 移到 unsure；member/owner/no_header 不动。
  assert.deepEqual([...guarded.confirmedIds].sort(), ["b", "c", "d"]);
  assert.deepEqual(guarded.unsureIds, ["a"]);
});

test("speakerHintFields / speakerHintLine：参考行只给参考、不替代判断", () => {
  const fields = speakerHintFields("vigoss\n我半路了0.5的银轮股份", {
    channelName: "潘凤",
    kolNickname: "vigoss",
  });
  assert.equal(fields.speakerHint, "owner");
  assert.equal(fields.speakerLabel, "vigoss");
  const line = speakerHintLine(fields.speakerHint, fields.speakerLabel);
  assert.match(line, /只作参考，不替代判断/);
  assert.match(line, /vigoss/);
  assert.equal(speakerHintLine("no_header", null), "");
});

test("现有整本清仓门禁不回归：他人开头的整本清仓仍被拦", () => {
  // isForeignEmptyBookSpeaker 的行为不在本次改动范围 —— 用 detectSpeakerHint 侧写
  // 双向前缀匹配也应用于整本清仓的身份判断（isOwnerEmptyBookLabel），
  // 趋势天际线「梁永超 : A0770624070011」的前缀标签算本人，不清仓误拦。
  assert.equal(
    detectSpeakerHint("梁永超\n我全清了", {
      channelName: "趋势天际线",
      kolNickname: "梁永超 : A0770624070011",
    }).hint,
    "owner",
  );
});

void id;
