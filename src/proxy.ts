import { NextResponse, type NextRequest } from "next/server";
import { verifyAdminTokenValue } from "@/lib/admin-token";
import { logInfo, requestId } from "@/lib/server-log";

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

  return NextResponse.next();
}

export const config = {
  matcher: ["/admin/:path*", "/api/:path*"],
};
