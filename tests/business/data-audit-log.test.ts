import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import { prisma } from "@/lib/db";

// The destructive statement audit runs in the database, so it needs a real
// database. The CI gate applies the migrations to a test database before it
// runs the business tests, so the triggers exist there.
describe("data audit log", () => {
  const email = "audit-probe@test.invalid";
  const channelName = "audit-probe-channel";

  before(async () => {
    await prisma.user.deleteMany({ where: { email } });
    await prisma.channel.deleteMany({ where: { name: channelName } });
  });

  after(async () => {
    await prisma.user.deleteMany({ where: { email } });
    await prisma.channel.deleteMany({ where: { name: channelName } });
    await prisma.dataAuditLog.deleteMany({ where: { rowId: { in: ["audit-probe"] } } });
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

  it("records a cascade that empties a child table", async () => {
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

    await prisma.user.delete({ where: { id: user.id } });

    const entries = await prisma.dataAuditLog.findMany({
      where: { tableName: "Subscription", rowId: subscription.id },
      orderBy: { at: "desc" },
    });
    assert.ok(
      entries.length > 0,
      "the cascade that emptied the child table left no trace",
    );
    assert.equal(entries[0].operation, "DELETE");
  });
});
