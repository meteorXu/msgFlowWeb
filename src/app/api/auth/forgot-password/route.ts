import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import nodemailer from "nodemailer";

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || "smtp.gmail.com",
  port: parseInt(process.env.SMTP_PORT || "587"),
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

function generateResetToken(): string {
  return Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
}

async function sendResetEmail(email: string, token: string) {
  const resetUrl = `${process.env.NEXTAUTH_URL}/reset-password?token=${token}`;

  await transporter.sendMail({
    from: `"海鲸 Whale" <${process.env.SMTP_USER}>`,
    to: email,
    subject: "重置您的 海鲸 · Whale 密码",
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #333;">密码重置请求</h2>
        <p>我们收到了您的密码重置请求。如果是您本人操作，请点击下面的链接重置密码：</p>
        <a href="${resetUrl}" style="display: inline-block; background: #4F86F7; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; margin: 16px 0;">重置密码</a>
        <p style="color: #666; font-size: 14px;">如果按钮无法点击，请复制以下链接到浏览器打开：</p>
        <p style="color: #666; font-size: 14px; word-break: break-all;">${resetUrl}</p>
        <p style="color: #999; font-size: 12px; margin-top: 24px;">该链接将在 1 小时后过期。</p>
        <p style="color: #999; font-size: 12px; margin-top: 8px;">如果您没有请求重置密码，请忽略此邮件。</p>
      </div>
    `,
  });
}

export async function POST(req: NextRequest) {
  try {
    const { email } = await req.json();

    if (!email) {
      return NextResponse.json({ message: "邮箱不能为空" }, { status: 400 });
    }

    const user = await prisma.user.findUnique({
      where: { email },
    });

    // Always return success to prevent email enumeration
    // But only actually send email if user exists
    if (!user) {
      return NextResponse.json({
        success: true,
        message: "如果该邮箱已注册，您将收到一封重置密码邮件"
      });
    }

    const resetToken = generateResetToken();
    const resetTokenExpiry = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await prisma.user.update({
      where: { email },
      data: {
        resetToken,
        resetTokenExpiry,
      },
    });

    try {
      await sendResetEmail(email, resetToken);
    } catch (emailError) {
      console.error("Failed to send reset email:", emailError);
    }

    return NextResponse.json({
      success: true,
      message: "如果该邮箱已注册，您将收到一封重置密码邮件"
    });
  } catch (error) {
    console.error("Forgot password error:", error);
    return NextResponse.json({ message: "请求失败" }, { status: 500 });
  }
}