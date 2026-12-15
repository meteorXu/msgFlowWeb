import { PrismaClient } from "@prisma/client";
import { readFileSync } from "node:fs";

/**
 * Compare the business invariants with the snapshot taken before the deploy.
 *
 * A release that empties a table is not a healthy release, whatever the
 * health endpoint says. Every check here is about a loss that no legitimate
 * operation produces: users and their children are never deleted by the
 * application, a cancelled subscription is an expiry and not a delete, and the
 * ledger of the current rule version only grows.
 *
 * Usage: node scripts/check-invariants.mjs <snapshot.json>
 */
// The snapshot lives on the host while the check runs inside the container,
// so the snapshot is either a path inside the container or standard input.
const snapshotPath = process.argv[2];
const before = JSON.parse(
  snapshotPath ? readFileSync(snapshotPath, "utf8") : readFileSync(0, "utf8"),
);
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

  const failures = [];
  const mustNotDrop = (label, now, then) => {
    if (now < then) failures.push(`${label} dropped from ${then} to ${now}`);
  };
  mustNotDrop("users", users, before.users);
  mustNotDrop("admin accounts", admins, before.admins);
  mustNotDrop("subscriptions", subscriptions, before.subscriptions);
  mustNotDrop("channel stars", channelStars, before.channelStars);
  mustNotDrop("channels", channels, before.channels);
  mustNotDrop("page events", pageEvents, before.pageEvents);
  mustNotDrop("messages", messages + messageHistory, before.messages);
  if (orphanSubscriptions > 0) failures.push(`${orphanSubscriptions} subscriptions have no user`);
  if (orphanChannelStars > 0) failures.push(`${orphanChannelStars} channel stars have no user`);
  if (before.topRuleVersion) {
    const now = ledger[before.topRuleVersion] ?? 0;
    if (now < (before.ledger?.[before.topRuleVersion] ?? 0)) {
      failures.push(
        `ledger ${before.topRuleVersion} dropped from ${before.ledger[before.topRuleVersion]} to ${now}`,
      );
    }
  }

  if (failures.length > 0) {
    console.error("Business invariant check failed:");
    for (const failure of failures) console.error(`- ${failure}`);
    process.exitCode = 1;
  } else {
    console.log(
      `Business invariants verified: users=${users} admins=${admins} subscriptions=${subscriptions} ` +
        `channels=${channels} pageEvents=${pageEvents} messages=${messages + messageHistory}`,
    );
  }
} finally {
  await prisma.$disconnect();
}
