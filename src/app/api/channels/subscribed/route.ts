import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { loadSubscribedChannels } from "@/lib/channel-list-service";

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    return NextResponse.json(await loadSubscribedChannels(session.user.id));
  } catch (error) {
    console.error("Failed to fetch subscriptions:", error);
    return NextResponse.json(
      { error: "Failed to fetch subscriptions" },
      { status: 500 }
    );
  }
}
