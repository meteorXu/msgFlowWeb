import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { sendVerificationEmail } from "@/lib/email";
import { generateVerificationToken } from "@/lib/email";

const VERIFICATION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export async function POST(req: NextRequest) {
  try {
    const { email } = await req.json();

    if (!email) {
      return NextResponse.json({ message: "邮箱不能为空" }, { status: 400 });
    }

    const user = await prisma.user.findUnique({ where: { email } });

    if (!user) {
      return NextResponse.json({ message: "该邮箱未注册" }, { status: 404 });
    }

    if (user.emailVerified) {
      return NextResponse.json({ message: "该邮箱已验证，请直接登录" }, { status: 400 });
    }

    const token = generateVerificationToken();
    await prisma.user.update({
      where: { id: user.id },
      data: {
        verificationToken: token,
        verificationTokenExpiry: new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS),
      },
    });

    try {
      await sendVerificationEmail(email, token);
    } catch (e) {
      console.error("Failed to send email:", e);
      return NextResponse.json({ message: "发送失败，请稍后重试" }, { status: 500 });
    }

    return NextResponse.json({ success: true, message: "验证邮件已发送" });
  } catch (error) {
    console.error("Resend verification error:", error);
    return NextResponse.json({ message: "发生错误" }, { status: 500 });
  }
}
