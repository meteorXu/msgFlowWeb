import { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";

export async function POST(req: NextRequest) {
  try {
    const { token, email, code, password } = await req.json();
    const tokenValue = typeof token === "string" ? token.trim() : "";
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const normalizedCode = typeof code === "string" ? code.trim() : "";
    const passwordValue = typeof password === "string" ? password : "";

    if ((!tokenValue && (!normalizedEmail || !normalizedCode)) || !passwordValue) {
      return NextResponse.json({ message: "邮箱、验证码和密码不能为空" }, { status: 400 });
    }

    if (passwordValue.length < 6) {
      return NextResponse.json({ message: "密码至少需要6个字符" }, { status: 400 });
    }

    const user = await prisma.user.findFirst({
      where: tokenValue
        ? {
            resetToken: tokenValue,
            resetTokenExpiry: { gt: new Date() },
          }
        : {
            email: normalizedEmail,
            resetToken: normalizedCode,
            resetTokenExpiry: { gt: new Date() },
          },
    });

    if (!user) {
      return NextResponse.json({ message: "验证码无效或已过期" }, { status: 400 });
    }

    const passwordHash = await bcrypt.hash(passwordValue, 12);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        resetToken: null,
        resetTokenExpiry: null,
      },
    });

    return NextResponse.json({
      success: true,
      message: "密码重置成功，请使用新密码登录"
    });
  } catch (error) {
    console.error("Reset password error:", error);
    return NextResponse.json({ message: "重置失败" }, { status: 500 });
  }
}
