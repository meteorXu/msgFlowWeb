import { NextRequest } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import {
  SubscriptionServiceError,
  unsubscribeByAdmin,
} from "@/lib/subscription-service";

export async function DELETE(req: NextRequest) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { subscriptionId } = await req.json();
    return Response.json(await unsubscribeByAdmin(adminId, subscriptionId));
  } catch (error) {
    if (error instanceof SubscriptionServiceError && error.code === "INVALID_REQUEST") {
      return new Response("Invalid request", { status: 400 });
    }
    if (
      error instanceof SubscriptionServiceError &&
      error.code === "SUBSCRIPTION_NOT_FOUND"
    ) {
      return new Response("Subscription not found", { status: 404 });
    }
    console.error("Failed to unsubscribe:", error);
    return new Response("Failed to delete", { status: 500 });
  }
}
