import { auth } from "@/lib/auth";
import { verifyAdminToken } from "@/lib/admin-auth";

export interface AdminRequestActor {
  id: string;
  via: "admin_token" | "session";
}

/**
 * 管理台接口的统一鉴权（#130）。
 *
 * 管理台页面用 adminToken cookie 登录，而改判机制（signal-overrides）历史上
 * 只认 next-auth 的 admin session。待确认队列要复用同一套改判写入，因此这里
 * 两种身份都接受：先用 adminToken，再用 next-auth session。
 */
export async function resolveAdminRequestActor(): Promise<AdminRequestActor | null> {
  const adminId = await verifyAdminToken();
  if (adminId) return { id: adminId, via: "admin_token" };

  const session = await auth();
  if (session?.user?.role === "admin" && session.user.id) {
    return { id: session.user.id, via: "session" };
  }
  return null;
}