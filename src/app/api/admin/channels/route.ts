import { NextResponse } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import { notifyTradingChannelSync } from "@/lib/trading-channel-sync";
import {
  AdminChannelError,
  createAdminChannel,
  listAdminChannels,
} from "@/lib/admin-channel-service";

function adminChannelErrorResponse(error: unknown) {
  if (!(error instanceof AdminChannelError)) return null;
  if (error.code === "DUPLICATE_CHAT_ID") {
    return NextResponse.json({ error: error.message }, { status: 409 });
  }
  return NextResponse.json({ error: error.message }, { status: 400 });
}

export async function GET() {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    return NextResponse.json(await listAdminChannels());
  } catch (error) {
    console.error("Failed to fetch channels:", error);
    return NextResponse.json({ error: "Failed to fetch" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await createAdminChannel(await req.json());
    await notifyTradingChannelSync("channel-created");
    return NextResponse.json(result);
  } catch (error) {
    const response = adminChannelErrorResponse(error);
    if (response) return response;

    console.error("Failed to create channel:", error);
    return NextResponse.json({ error: "Failed to create" }, { status: 500 });
  }
}
