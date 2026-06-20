import { NextRequest } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import {
  AdminUserServiceError,
  getAdminUserDetail,
  updateAdminUser,
} from "@/lib/admin-user-service";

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
    return Response.json(await getAdminUserDetail(userId));
  } catch (error) {
    if (error instanceof AdminUserServiceError && error.code === "USER_NOT_FOUND") {
      return new Response("User not found", { status: 404 });
    }
    console.error("Failed to fetch user detail:", error);
    return new Response("Failed to fetch", { status: 500 });
  }
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { userId } = await params;
  const body = await req.json();

  try {
    return Response.json(await updateAdminUser({ ...body, adminId, userId }));
  } catch (error) {
    if (error instanceof AdminUserServiceError && error.code === "USER_NOT_FOUND") {
      return new Response("User not found", { status: 404 });
    }
    if (
      error instanceof AdminUserServiceError &&
      error.code === "INSUFFICIENT_POINTS_FOR_RESEARCH_VIP"
    ) {
      return new Response("Insufficient points for Research VIP", { status: 400 });
    }
    console.error("Failed to update user:", error);
    return new Response("Failed to update", { status: 500 });
  }
}
