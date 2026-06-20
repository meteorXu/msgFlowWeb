import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  subscribeToChannel,
  SubscriptionServiceError,
  unsubscribeFromChannel,
} from "@/lib/subscription-service";

function subscriptionErrorResponse(error: unknown): NextResponse | null {
  if (!(error instanceof SubscriptionServiceError)) return null;

  switch (error.code) {
    case "NOT_SUBSCRIBED":
      return NextResponse.json({ error: "Not subscribed" }, { status: 400 });
    case "CHANNEL_NOT_FOUND":
      return NextResponse.json({ error: "Channel not found" }, { status: 404 });
    case "CHANNEL_INACTIVE":
      return NextResponse.json({ error: "该渠道暂不可用" }, { status: 400 });
    case "CHANNEL_UNLISTED":
      return NextResponse.json({ error: "该渠道已下架，暂不可订阅" }, { status: 400 });
    case "RESEARCH_CHANNEL":
      return NextResponse.json(
        { error: "智库频道不支持单独订阅，请开通智库 VIP" },
        { status: 400 },
      );
    case "ALREADY_SUBSCRIBED":
      return NextResponse.json({ error: "Already subscribed" }, { status: 400 });
    case "INSUFFICIENT_POINTS":
      return NextResponse.json({ error: "Insufficient points" }, { status: 400 });
    default:
      return null;
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { channelId } = await req.json();
    return NextResponse.json(await unsubscribeFromChannel(session.user.id, channelId));
  } catch (error) {
    const response = subscriptionErrorResponse(error);
    if (response) return response;

    console.error("Failed to unsubscribe:", error);
    return NextResponse.json(
      { error: "Failed to unsubscribe" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { channelId, billingCycle } = await req.json();
    return NextResponse.json(await subscribeToChannel(session.user.id, channelId, billingCycle));
  } catch (error) {
    const response = subscriptionErrorResponse(error);
    if (response) return response;

    console.error("Failed to subscribe:", error);
    return NextResponse.json(
      { error: "Failed to subscribe" },
      { status: 500 }
    );
  }
}
