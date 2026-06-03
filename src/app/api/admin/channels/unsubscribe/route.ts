import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";

export async function DELETE(req: NextRequest) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { subscriptionId } = await req.json();

    if (!subscriptionId) {
      return new Response("Invalid request", { status: 400 });
    }

    const subscription = await prisma.subscription.findUnique({
      where: { id: subscriptionId },
      select: { userId: true, channelId: true },
    });

    if (!subscription) {
      return new Response("Subscription not found", { status: 404 });
    }

    // Drop the star (if any) atomically with the subscription so the
    // user's sidebar "常用" section doesn't keep a stale entry.
    await prisma.$transaction([
      prisma.channelStar.deleteMany({
        where: {
          userId: subscription.userId,
          channelId: subscription.channelId,
        },
      }),
      prisma.subscription.delete({
        where: { id: subscriptionId },
      }),
    ]);

    return Response.json({ success: true });
  } catch (error) {
    console.error("Failed to unsubscribe:", error);
    return new Response("Failed to delete", { status: 500 });
  }
}