import { verifyAdminToken } from "@/lib/admin-auth";
import { notifyTradingChannelSync } from "@/lib/trading-channel-sync";
import {
  AdminChannelError,
  deleteAdminChannel,
  updateAdminChannel,
} from "@/lib/admin-channel-service";

function adminChannelErrorResponse(error: unknown): Response | null {
  if (!(error instanceof AdminChannelError)) return null;
  return Response.json(
    { error: error.message },
    { status: error.code === "DUPLICATE_CHAT_ID" ? 409 : 400 },
  );
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { id } = await params;
    const result = await updateAdminChannel(id, await req.json(), adminId);
    const signalContextVersion = result.channel.signalContextVersion;

    await notifyTradingChannelSync(`channel-updated:${id}`);
    return Response.json({
      ...result,
      signalContextVersion,
      refreshQueued: true,
      // Kept for older admin clients. It means a durable job was queued, not
      // that the historical rebuild has already completed.
      refreshScheduled: true,
    });
  } catch (error) {
    const response = adminChannelErrorResponse(error);
    if (response) return response;

    console.error("Failed to update channel:", error);
    return new Response("Failed to update", { status: 500 });
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { id } = await params;
    await deleteAdminChannel(id);
    await notifyTradingChannelSync(`channel-deleted:${id}`);
    return Response.json({ success: true });
  } catch (error) {
    console.error("Failed to delete channel:", error);
    return new Response("Failed to delete", { status: 500 });
  }
}
