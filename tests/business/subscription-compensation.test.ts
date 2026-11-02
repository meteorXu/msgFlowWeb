import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@/lib/db";
import { compensateChannelUnlisting } from "@/lib/subscription-compensation";
import { addDays } from "date-fns";

describe("subscription compensation", () => {
  const now = new Date("2026-08-30T10:00:00Z");

  it("should compensate users when channel is unlisted", async () => {
    // 创建测试频道（上架）
    const channel = await prisma.channel.create({
      data: {
        name: "Test Channel",
        feishuChatIds: JSON.stringify([{ chat_id: "test_compensation_1", chat_group_name: "Test" }]),
        monthlyCost: 30, // 每天1积分
        isListed: true,
        isActive: true,
      },
    });

    // 创建测试用户
    const user1 = await prisma.user.create({
      data: {
        email: "comp_user1@test.com",
        inviteCode: "COMP1",
        points: 100,
      },
    });

    const user2 = await prisma.user.create({
      data: {
        email: "comp_user2@test.com",
        inviteCode: "COMP2",
        points: 100,
      },
    });

    // 创建订阅：user1订阅30天（还剩20天），user2订阅10天（还剩5天）
    const sub1 = await prisma.subscription.create({
      data: {
        userId: user1.id,
        channelId: channel.id,
        subscribedAt: addDays(now, -10), // 10天前订阅
        expiresAt: addDays(now, 20), // 还剩20天
      },
    });

    const sub2 = await prisma.subscription.create({
      data: {
        userId: user2.id,
        channelId: channel.id,
        // 订阅周期固定 30 天（与生产一致：expiresAt = addMonths(subscribedAt, n)）。
        // 原先写的是"5天前订阅、还剩5天"的 10 天跨度，按月价 30 折算成 3 分/天，
        // 与测试期望的 5 分对不上 —— 那是 fixture 不真实，不是代码算错。
        subscribedAt: addDays(now, -25), // 25天前订阅
        expiresAt: addDays(now, 5), // 还剩5天
      },
    });

    // 执行补偿
    const result = await compensateChannelUnlisting(channel.id, "admin_test", { now });

    assert.equal(result.affectedUsers, 2);
    // user1: 20天退款 + 1天补偿 = 21积分
    // user2: 5天退款 + 1天补偿 = 6积分
    assert.equal(result.totalRefund, 20 + 5);
    assert.equal(result.totalCompensation, 1 + 1);

    // 验证订阅已终止
    const updatedSub1 = await prisma.subscription.findUnique({ where: { id: sub1.id } });
    const updatedSub2 = await prisma.subscription.findUnique({ where: { id: sub2.id } });
    assert.equal(updatedSub1?.expiresAt?.getTime(), now.getTime());
    assert.equal(updatedSub2?.expiresAt?.getTime(), now.getTime());

    // 验证积分已退还
    const updatedUser1 = await prisma.user.findUnique({ where: { id: user1.id } });
    const updatedUser2 = await prisma.user.findUnique({ where: { id: user2.id } });
    assert.equal(updatedUser1?.points, 100 + 21); // 原100 + 退款20 + 补偿1
    assert.equal(updatedUser2?.points, 100 + 6); // 原100 + 退款5 + 补偿1

    // 验证积分历史
    const history1 = await prisma.pointsHistory.findFirst({
      where: { userId: user1.id, type: "channel_unlisting_compensation" },
    });
    const history2 = await prisma.pointsHistory.findFirst({
      where: { userId: user2.id, type: "channel_unlisting_compensation" },
    });
    assert.equal(history1?.amount, 21);
    assert.equal(history2?.amount, 6);
    assert.ok(history1?.remark?.includes("频道「Test Channel」下架补偿"));
    assert.ok(history1?.remark?.includes("剩余20天"));
  });

  it("should not compensate if channel is already unlisted", async () => {
    const channel = await prisma.channel.create({
      data: {
        name: "Already Unlisted",
        feishuChatIds: JSON.stringify([{ chat_id: "test_comp_already", chat_group_name: "Test" }]),
        monthlyCost: 30,
        isListed: false, // 已经下架
        isActive: true,
      },
    });

    const result = await compensateChannelUnlisting(channel.id, "admin_test", { now });
    assert.equal(result.affectedUsers, 0);
    assert.equal(result.totalRefund, 0);
    assert.equal(result.totalCompensation, 0);
  });

  it("should not compensate expired subscriptions", async () => {
    const channel = await prisma.channel.create({
      data: {
        name: "Test Expired",
        feishuChatIds: JSON.stringify([{ chat_id: "test_comp_expired", chat_group_name: "Test" }]),
        monthlyCost: 30,
        isListed: true,
        isActive: true,
      },
    });

    const user = await prisma.user.create({
      data: {
        email: "comp_expired@test.com",
        inviteCode: "COMPEXP",
        points: 100,
      },
    });

    // 订阅已过期
    await prisma.subscription.create({
      data: {
        userId: user.id,
        channelId: channel.id,
        subscribedAt: addDays(now, -40),
        expiresAt: addDays(now, -10), // 10天前已过期
      },
    });

    const result = await compensateChannelUnlisting(channel.id, "admin_test", { now });
    assert.equal(result.affectedUsers, 0);

    const updatedUser = await prisma.user.findUnique({ where: { id: user.id } });
    assert.equal(updatedUser?.points, 100); // 积分未变
  });
});
