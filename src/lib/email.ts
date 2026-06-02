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

function generateVerificationToken(): string {
  return Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
}

async function sendVerificationEmail(email: string, token: string) {
  const verifyUrl = `${process.env.NEXTAUTH_URL}/verify?token=${token}`;

  await transporter.sendMail({
    from: `"海鲸 Whale" <${process.env.SMTP_USER}>`,
    to: email,
    subject: "验证您的 海鲸 · Whale 账号",
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #0c4a6e;">欢迎加入 海鲸 · Whale</h2>
        <p style="color: #475569; font-style: italic; font-size: 14px; margin: -8px 0 16px;">The first to feel the tide.</p>
        <p>请点击下面的链接验证您的邮箱地址：</p>
        <a href="${verifyUrl}" style="display: inline-block; background: #0c4a6e; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; margin: 16px 0;">验证邮箱</a>
        <p style="color: #666; font-size: 14px;">如果按钮无法点击，请复制以下链接到浏览器打开：</p>
        <p style="color: #666; font-size: 14px; word-break: break-all;">${verifyUrl}</p>
        <p style="color: #999; font-size: 12px; margin-top: 24px;">该链接将在 24 小时后过期。</p>
      </div>
    `,
  });
}

export { generateVerificationToken, sendVerificationEmail };
