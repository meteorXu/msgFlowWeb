import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { cookies } from "next/headers";

export async function verifyAdminToken(): Promise<string | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get("adminToken")?.value;

    if (!token) {
      return null;
    }

    const decoded = Buffer.from(token, "base64").toString("utf-8");
    const [adminId, timestamp] = decoded.split(":");

    // Token expires after 24 hours
    const tokenAge = Date.now() - parseInt(timestamp);
    if (tokenAge > 24 * 60 * 60 * 1000) {
      return null;
    }

    const admin = await prisma.admin.findUnique({
      where: { id: adminId },
    });

    return admin?.id || null;
  } catch {
    return null;
  }
}