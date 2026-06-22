import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isUserAvatarAsset } from "@/lib/avatar-assets";
import { prisma } from "@/lib/db";

export async function POST(req: Request) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { avatarPath } = await req.json();
    if (!isUserAvatarAsset(avatarPath)) {
      return NextResponse.json({ error: "Invalid avatar" }, { status: 400 });
    }

    const user = await prisma.user.update({
      where: { id: session.user.id },
      data: { avatarPath },
      select: { avatarPath: true },
    });

    return NextResponse.json(user);
  } catch (error) {
    console.error("Failed to update avatar:", error);
    return NextResponse.json({ error: "Failed to update avatar" }, { status: 500 });
  }
}
