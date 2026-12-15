import { PrismaClient } from "@prisma/client";

/**
 * Capture the business invariants a deployment must not break.
 *
 * The 2026-12-13 cascade deleted the user table and its children while the
 * deploy pipeline reported success: the verification only checked that the
 * database answered. These numbers are the evidence a release has to keep.
 *
 * Usage: node scripts/capture-invariants.mjs   (prints the JSON on stdout)
 */
const prisma = new PrismaClient();

async function orphanCount(table, foreignKey) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT count(*)::bigint AS count FROM "${table}" t LEFT JOIN "User" u ON u.id = t."${foreignKey}" WHERE u.id IS NULL`,
  );
  return Number(rows[0]?.count ?? 0);
}

try {
  const [users, admins, subscriptions, channelStars, channels, pageEvents, messages, messageHistory] =
    await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { role: "admin" } }),
      prisma.subscription.count(),
      prisma.channelStar.count(),
      prisma.channel.count(),
      prisma.pageEvent.count(),
      prisma.message.count(),
      prisma.messageHistory.count(),
    ]);
  const [orphanSubscriptions, orphanChannelStars, ledgerByVersion] = await Promise.all([
    orphanCount("Subscription", "userId"),
    orphanCount("ChannelStar", "userId"),
    prisma.$queryRaw`SELECT "ruleVersion", count(*)::bigint AS count FROM "SignalClassification" GROUP BY 1`,
  ]);

  const ledger = Object.fromEntries(
    ledgerByVersion.map((row) => [row.ruleVersion, Number(row.count)]),
  );
  const topRuleVersion =
    Object.entries(ledger).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  const snapshot = {
    capturedAt: new Date().toISOString(),
    users,
    admins,
    subscriptions,
    channelStars,
    channels,
    pageEvents,
    messages: messages + messageHistory,
    orphanSubscriptions,
    orphanChannelStars,
    topRuleVersion,
    ledger,
  };
  console.log(JSON.stringify(snapshot));
} finally {
  await prisma.$disconnect();
}
