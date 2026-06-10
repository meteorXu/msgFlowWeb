import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";

export async function GET() {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const users = await prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        email: true,
        name: true,
        points: true,
        inviteCode: true,
        createdAt: true,
        isActive: true,
        isVip: true,
        subscriptions: { select: { id: true } },
      },
    });

    // Get invited count for each user
    const userIds = users.map((u) => u.id);
    const invitedCounts = await prisma.user.groupBy({
      by: ["invitedBy"],
      where: { invitedBy: { in: userIds } },
      _count: { id: true },
    });
    const invitedCountMap = Object.fromEntries(
      invitedCounts.map((ic) => [ic.invitedBy, ic._count.id])
    );

    const usersWithCounts = users.map((u) => ({
      ...u,
      invitedCount: invitedCountMap[u.id] || 0,
    }));

    return Response.json(usersWithCounts);
  } catch (error) {
    console.error("Failed to fetch users:", error);
    return new Response("Failed to fetch", { status: 500 });
  }
}
