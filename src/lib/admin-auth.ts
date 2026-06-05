import { prisma } from "@/lib/db";
import { cookies } from "next/headers";
import { verifyAdminTokenValue } from "@/lib/admin-token";

export async function verifyAdminToken(): Promise<string | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get("adminToken")?.value;

    const adminId = await verifyAdminTokenValue(token);
    if (!adminId) return null;

    const admin = await prisma.admin.findUnique({
      where: { id: adminId },
    });

    return admin?.id || null;
  } catch {
    return null;
  }
}
