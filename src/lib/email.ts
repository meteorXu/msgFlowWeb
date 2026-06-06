import nodemailer from "nodemailer";
import { randomBytes } from "crypto";

function readEnv(name: string): string {
  const value = process.env[name]?.trim() ?? "";
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1).trim();
  }
  return value;
}

function createTransporter() {
  const host = readEnv("SMTP_HOST") || "smtp.gmail.com";
  const port = Number.parseInt(readEnv("SMTP_PORT") || "587", 10);
  const user = readEnv("SMTP_USER");
  const pass = readEnv("SMTP_PASS");

  if (!Number.isFinite(port)) {
    throw new Error("SMTP_PORT is invalid");
  }

  if (!user || !pass) {
    throw new Error("SMTP_USER or SMTP_PASS is missing");
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: {
      user,
      pass,
    },
  });
}

function getFromAddress(): string {
  const from = readEnv("SMTP_FROM");
  const user = readEnv("SMTP_USER");
  return from || `"海鲸 Whale" <${user}>`;
}

function generateVerificationToken(): string {
  return randomBytes(32).toString("base64url");
}

function generateVerificationCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

async function sendVerificationEmail(email: string, code: string) {
  const transporter = createTransporter();
  await transporter.sendMail({
    from: getFromAddress(),
    to: email,
    subject: "您的 海鲸 · Whale 注册验证码",
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #0c4a6e;">欢迎加入 海鲸 · Whale</h2>
        <p style="color: #475569; font-style: italic; font-size: 14px; margin: -8px 0 16px;">The first to feel the tide.</p>
        <p>请在注册页输入以下验证码完成邮箱验证：</p>
        <div style="font-size: 32px; letter-spacing: 8px; font-weight: 700; color: #0c4a6e; padding: 16px 20px; background: #f1f5f9; border: 1px solid #cbd5e1; display: inline-block; margin: 16px 0;">${code}</div>
        <p style="color: #999; font-size: 12px; margin-top: 24px;">验证码将在 15 分钟后过期。如果不是您本人操作，请忽略此邮件。</p>
      </div>
    `,
  });
}

async function sendPasswordResetCodeEmail(email: string, code: string) {
  const transporter = createTransporter();
  await transporter.sendMail({
    from: getFromAddress(),
    to: email,
    subject: "您的 海鲸 · Whale 密码重置验证码",
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #0c4a6e;">密码重置验证码</h2>
        <p>请在密码重置页输入以下验证码，并设置新密码：</p>
        <div style="font-size: 32px; letter-spacing: 8px; font-weight: 700; color: #0c4a6e; padding: 16px 20px; background: #f1f5f9; border: 1px solid #cbd5e1; display: inline-block; margin: 16px 0;">${code}</div>
        <p style="color: #999; font-size: 12px; margin-top: 24px;">验证码将在 15 分钟后过期。如果您没有请求重置密码，请忽略此邮件。</p>
      </div>
    `,
  });
}

export {
  generateVerificationCode,
  generateVerificationToken,
  sendPasswordResetCodeEmail,
  sendVerificationEmail,
};
