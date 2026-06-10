import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createAdminToken } from "@/lib/admin-token";
import {
  checkAdminLoginRateLimit,
  clearAdminLoginFailure,
  recordAdminLoginFailure,
} from "@/lib/admin-login-rate-limit";

const INVALID_LOGIN_RESPONSE = { error: "Invalid credentials" };
const DUMMY_ADMIN_HASH = "$2a$12$QvA4cvY8aB3.C8tg8euOR.2XrOOXYR6my/LcUd8wwWwvzbo8Kp9ku";

export async function GET(req: Request) {
  return NextResponse.redirect(new URL("/admin/login", req.url));
}

export async function POST(req: Request) {
  try {
    const { username, password } = await req.json();

    if (!username || !password) {
      return NextResponse.json({ error: "Username and password required" }, { status: 400 });
    }

    const normalizedUsername = String(username).trim();
    const passwordValue = String(password);

    const limit = await checkAdminLoginRateLimit(req, normalizedUsername);
    if (limit.limited) {
      return NextResponse.json(
        { error: "Too many attempts", retryAfter: limit.retryAfterSec ?? 900 },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSec ?? 900) },
        },
      );
    }

    const admin = await prisma.admin.findUnique({
      where: { username: normalizedUsername },
    });

    const valid = await bcrypt.compare(passwordValue, admin?.passwordHash ?? DUMMY_ADMIN_HASH);
    if (!admin || !valid) {
      const failure = await recordAdminLoginFailure(req, normalizedUsername);
      if (failure.limited) {
        return NextResponse.json(
          { error: "Too many attempts", retryAfter: failure.retryAfterSec ?? 900 },
          {
            status: 429,
            headers: { "Retry-After": String(failure.retryAfterSec ?? 900) },
          },
        );
      }
      return NextResponse.json(INVALID_LOGIN_RESPONSE, { status: 401 });
    }

    await clearAdminLoginFailure(req, normalizedUsername);

    const token = await createAdminToken(admin.id);

    // Set HttpOnly cookie
    const cookieStore = await cookies();
    cookieStore.set("adminToken", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 60 * 60 * 24, // 24 hours
      path: "/",
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Admin login error:", error);
    return NextResponse.json({ error: "Login failed" }, { status: 500 });
  }
}
