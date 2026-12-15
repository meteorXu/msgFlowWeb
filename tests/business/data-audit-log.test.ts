import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import { prisma } from "@/lib/db";

// The destructive statement audit runs in the database, so it needs a real
// database. The CI gate applies the migrations to a test database before it
// runs the business tests, so the triggers exist there.
describe("data audit log", () => {
  const email = "audit-probe@test.invalid";
  const channelName = "audit-probe-channel";

  // The foreign keys to "User" are ON DELETE RESTRICT, so the children have
  // to go first. That is the point of the constraint.
  async function removeProbeRows() {
    await prisma.subscription.deleteMany({ where: { user: { email } } });
    await prisma.channelStar.deleteMany({ where: { user: { email } } });
    await prisma.pointsHistory.deleteMany({ where: { user: { email } } });
    await prisma.pageEvent.deleteMany({ where: { user: { email } } });
    await prisma.user.deleteMany({ where: { email } });
    await prisma.channel.deleteMany({ where: { name: channelName } });
  }

  before(async () => {
    await removeProbeRows();
    await prisma.dataAuditLog.deleteMany({ where: { tableName: { in: ["User", "Subscription"] } } });
  });

  after(async () => {
    await removeProbeRows();
    await prisma.dataAuditLog.deleteMany({ where: { tableName: { in: ["User", "Subscription"] } } });
  });

  it("records who deleted a row and with which statement", async () => {
    const user = await prisma.user.create({
      data: {
        email,
        inviteCode: "audit-probe",
        passwordHash: "x",
        name: "audit probe",
      },
    });

    await prisma.user.delete({ where: { id: user.id } });

    const entries = await prisma.dataAuditLog.findMany({
      where: { tableName: "User", rowId: user.id },
      orderBy: { at: "desc" },
    });
    assert.ok(entries.length > 0, "the deletion was not attributed to a session");
    const entry = entries[0];
    assert.equal(entry.operation, "DELETE");
    assert.equal(entry.rowId, user.id);
    assert.ok(entry.actor, "the audit entry does not name the database role");
    assert.match(entry.statement ?? "", /DELETE/i);
  });

  it("refuses to delete a user that still owns rows", async () => {
    // The foreign keys to "User" are ON DELETE RESTRICT: the child rows keep
    // the user alive, so one mistaken statement cannot empty four tables the
    // way the cascade of 2026-12-13 did.
    const channel = await prisma.channel.create({
      data: {
        name: channelName,
        feishuChatIds: JSON.stringify([{ chat_id: "audit_probe", chat_group_name: "audit" }]),
        monthlyCost: 0,
      },
    });
    const user = await prisma.user.create({
      data: {
        email,
        inviteCode: "audit-probe",
        passwordHash: "x",
        name: "audit probe",
      },
    });
    const subscription = await prisma.subscription.create({
      data: { userId: user.id, channelId: channel.id },
    });

    await assert.rejects(
      () => prisma.user.delete({ where: { id: user.id } }),
      "the delete of a user with a subscription was allowed",
    );

    const survivors = await prisma.subscription.findMany({
      where: { id: subscription.id },
    });
    assert.equal(survivors.length, 1, "the subscription was deleted anyway");
    const stillThere = await prisma.user.findMany({ where: { id: user.id } });
    assert.equal(stillThere.length, 1, "the user was deleted anyway");
  });
});
