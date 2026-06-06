import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { generateVerificationCode, sendPasswordResetCodeEmail } from "@/lib/email";

const RESET_CODE_TTL_MS = 15 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;

export async function POST(req: NextRequest) {
  try {
    const { email } = await req.json();
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";

    if (!normalizedEmail) {
      return NextResponse.json({ message: "邮箱不能为空" }, { status: 400 });
    }

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    // Always return success to prevent email enumeration
    // But only actually send email if user exists
    if (!user) {
      return NextResponse.json({
        success: true,
        message: "如果该邮箱已注册，您将收到一封验证码邮件"
      });
    }

    const resetTokenExpiryMs = user.resetTokenExpiry?.getTime() ?? 0;
    if (user.resetToken && resetTokenExpiryMs - Date.now() > RESET_CODE_TTL_MS - RESEND_COOLDOWN_MS) {
      return NextResponse.json({
        success: true,
        message: "如果该邮箱已注册，您将收到一封验证码邮件"
      });
    }

    const resetCode = generateVerificationCode();
    const resetTokenExpiry = new Date(Date.now() + RESET_CODE_TTL_MS);

    await prisma.user.update({
      where: { email: normalizedEmail },
      data: {
        resetToken: resetCode,
        resetTokenExpiry,
      },
    });

    try {
      await sendPasswordResetCodeEmail(normalizedEmail, resetCode);
    } catch (emailError) {
      console.error("Failed to send reset email:", emailError);
    }

    return NextResponse.json({
      success: true,
      message: "如果该邮箱已注册，您将收到一封验证码邮件"
    });
  } catch (error) {
    console.error("Forgot password error:", error);
    return NextResponse.json({ message: "请求失败" }, { status: 500 });
  }
}
