import { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

async function verifyUserByToken(token: string) {
  const user = await prisma.user.findFirst({
    where: {
      verificationToken: token,
      verificationTokenExpiry: { gt: new Date() },
    },
  });

  if (!user || user.emailVerified) return null;

  await prisma.user.update({
    where: { id: user.id },
    data: {
      emailVerified: new Date(),
      verificationToken: null,
      verificationTokenExpiry: null,
    },
  });

  return user;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const token = searchParams.get("token");

  if (!token) {
    return new Response("Missing token", { status: 400 });
  }

  try {
    const user = await verifyUserByToken(token);
    if (!user) {
      return new Response("Invalid token", { status: 400 });
    }

    return new Response(
      `<html><body><h1>邮箱验证成功！</h1><p>您的邮箱已验证成功，现在可以正常登录了。</p><a href="/login">前往登录</a></body></html>`,
      { headers: { "Content-Type": "text/html" } }
    );
  } catch (error) {
    console.error("Verification error:", error);
    return new Response("Verification failed", { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const { email, code } = await req.json();
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const normalizedCode = typeof code === "string" ? code.trim() : "";

    if (!normalizedEmail || !/^\d{6}$/.test(normalizedCode)) {
      return NextResponse.json({ message: "请输入邮箱和6位验证码" }, { status: 400 });
    }

    const user = await prisma.user.findFirst({
      where: {
        email: normalizedEmail,
        verificationToken: normalizedCode,
        verificationTokenExpiry: { gt: new Date() },
      },
    });

    if (!user) {
      return NextResponse.json({ message: "验证码无效或已过期" }, { status: 400 });
    }

    if (user.emailVerified) {
      return NextResponse.json({ message: "该邮箱已验证，请直接登录" }, { status: 400 });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerified: new Date(),
        verificationToken: null,
        verificationTokenExpiry: null,
      },
    });

    return NextResponse.json({ success: true, message: "邮箱验证成功" });
  } catch (error) {
    console.error("Verification error:", error);
    return NextResponse.json({ message: "验证失败" }, { status: 500 });
  }
}
