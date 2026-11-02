import { NextResponse, type NextRequest } from "next/server";
import { verifyAdminTokenValue } from "@/lib/admin-token";
import { logInfo, requestId } from "@/lib/server-log";
import { prisma } from "@/lib/db";

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/api/")) {
    logInfo("api", "request", {
      reqId: requestId("api"),
      method: request.method,
      pathname,
      search: request.nextUrl.search,
    });
    return NextResponse.next();
  }

  if (pathname === "/admin/login" || pathname.startsWith("/admin/login/")) {
    return NextResponse.next();
  }

  const adminId = await verifyAdminTokenValue(request.cookies.get("adminToken")?.value);
  if (!adminId) {
    const login = new URL("/admin/login", request.url);
    login.searchParams.set("next", pathname);
    return NextResponse.redirect(login);
  }

  // 签名有效不代表账号还在：被删除的 Admin，其 token 在有效期内仍能
  // 渲染 /admin 页面（API 路由本来就会查库拒绝，页面不会）。
  const admin = await prisma.admin.findUnique({
    where: { id: adminId },
    select: { id: true },
  });
  if (!admin) {
    const login = new URL("/admin/login", request.url);
    login.searchParams.set("next", pathname);
    return NextResponse.redirect(login);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/admin/:path*", "/api/:path*"],
};
