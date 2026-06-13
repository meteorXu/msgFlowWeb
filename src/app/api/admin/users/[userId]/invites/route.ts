import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { userId } = await params;

  try {
    const invites = await prisma.user.findMany({
      where: { invitedBy: userId },
      select: {
        id: true,
        email: true,
        name: true,
        points: true,
        inviteCode: true,
        createdAt: true,
        isActive: true,
        isVip: true,
        inviteRewardClaimed: true,
        inviteRewardClaimedAt: true,
      },
      orderBy: { createdAt: "desc" },
    });

    return Response.json(
      invites.map((invite) => ({
        id: invite.id,
        email: invite.email,
        name: invite.name,
        points: invite.points,
        inviteCode: invite.inviteCode,
        createdAt: invite.createdAt.toISOString(),
        isActive: invite.isActive,
        isVip: invite.isVip,
        inviteRewardClaimed: invite.inviteRewardClaimed,
        inviteRewardClaimedAt: invite.inviteRewardClaimedAt?.toISOString() ?? null,
      })),
    );
  } catch (error) {
    console.error("Failed to fetch invited users:", error);
    return new Response("Failed to fetch", { status: 500 });
  }
}
