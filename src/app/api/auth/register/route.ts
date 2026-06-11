import { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { createHash } from "crypto";
import { prisma } from "@/lib/db";
import { generateVerificationCode, sendVerificationEmail } from "@/lib/email";
import { isDisposableEmail } from "@/lib/disposableEmails";
import { validateUsernamePolicy } from "@/lib/username-policy";

// Per-inviter rate cap: max successful invite rewards paid in a 24h window.
const INVITE_DAILY_LIMIT = 5;
const REGISTER_BONUS_POINTS = 50;
const VERIFICATION_CODE_TTL_MS = 15 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

interface RegisterCodePayload {
  code: string;
  email: string;
  expiresAt: number;
  sentAt?: number;
}

function generateInviteCode(): string {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

function registerCodeKey(email: string): string {
  const hash = createHash("sha256").update(email).digest("hex").slice(0, 24);
  return `register_code:${hash}`;
}

function parseRegisterCode(value: string): RegisterCodePayload | null {
  try {
    const parsed = JSON.parse(value) as Partial<RegisterCodePayload>;
    if (
      typeof parsed.code !== "string" ||
      typeof parsed.email !== "string" ||
      typeof parsed.expiresAt !== "number"
    ) {
      return null;
    }
    return {
      code: parsed.code,
      email: parsed.email,
      expiresAt: parsed.expiresAt,
      sentAt: typeof parsed.sentAt === "number" ? parsed.sentAt : undefined,
    };
  } catch {
    return null;
  }
}

async function verifyTurnstileToken(token: string, remoteIp: string | null): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (!token) return false;

  const body = new URLSearchParams({
    secret,
    response: token,
  });
  if (remoteIp) body.set("remoteip", remoteIp);

  try {
    const res = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      body,
    });
    const json = (await res.json()) as { success?: boolean };
    return json.success === true;
  } catch (error) {
    console.error("Turnstile verification failed:", error);
    return false;
  }
}

export async function POST(req: NextRequest) {
  try {
    const { action, email, code, password, username, inviteCode, captchaToken } = await req.json();
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const usernamePolicy = validateUsernamePolicy(username);
    const normalizedUsername = usernamePolicy.username;
    const nickname = normalizedUsername;
    const passwordValue = typeof password === "string" ? password : "";
    const inviteCodeValue = typeof inviteCode === "string" ? inviteCode.trim().toUpperCase() : "";
    const captchaTokenValue = typeof captchaToken === "string" ? captchaToken : "";

    if (!normalizedEmail) {
      return NextResponse.json({ message: "邮箱不能为空" }, { status: 400 });
    }

    // Reject disposable / throwaway email domains up front.
    // Bots can register thousands per minute against these — see disposableEmails.ts.
    if (isDisposableEmail(normalizedEmail)) {
      return NextResponse.json(
        { message: "该邮箱域名不被支持，请使用真实邮箱" },
        { status: 400 }
      );
    }

    const existing = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (existing?.emailVerified) {
      return NextResponse.json({ message: "该邮箱已被注册" }, { status: 400 });
    }

    if (!usernamePolicy.ok) {
      return NextResponse.json({ message: usernamePolicy.message }, { status: 400 });
    }

    const existingUsername = await prisma.user.findFirst({
      where: { name: normalizedUsername },
      select: { id: true, email: true },
    });

    if (existingUsername && existingUsername.email !== normalizedEmail) {
      return NextResponse.json({ message: "用户名已被占用" }, { status: 400 });
    }

    if (action === "send-code") {
      if (passwordValue.length < 6) {
        return NextResponse.json({ message: "请先设置至少6个字符的密码" }, { status: 400 });
      }

      const remoteIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
      const captchaOk = await verifyTurnstileToken(captchaTokenValue, remoteIp);
      if (!captchaOk) {
        return NextResponse.json({ message: "人机验证失败，请重新验证后再试" }, { status: 400 });
      }

      const key = registerCodeKey(normalizedEmail);
      const existingCodeRow = await prisma.systemSettings.findUnique({
        where: { key },
        select: { value: true },
      });
      const existingCode = parseRegisterCode(existingCodeRow?.value ?? "");
      if (existingCode?.sentAt && Date.now() - existingCode.sentAt < RESEND_COOLDOWN_MS) {
        return NextResponse.json(
          { message: "验证码发送过于频繁，请稍后再试" },
          { status: 429 },
        );
      }

      const verificationCode = generateVerificationCode();
      const payload = {
        code: verificationCode,
        email: normalizedEmail,
        expiresAt: Date.now() + VERIFICATION_CODE_TTL_MS,
        sentAt: Date.now(),
      } satisfies RegisterCodePayload;

      await prisma.systemSettings.upsert({
        where: { key },
        update: {
          value: JSON.stringify(payload),
          description: "Pending registration verification code",
        },
        create: {
          key,
          value: JSON.stringify(payload),
          description: "Pending registration verification code",
        },
      });

      try {
        await sendVerificationEmail(normalizedEmail, verificationCode);
      } catch (emailError) {
        console.error("Failed to send verification email:", emailError);
        await prisma.systemSettings.deleteMany({
          where: { key },
        });
        return NextResponse.json({ message: "验证码发送失败，请稍后重试" }, { status: 500 });
      }

      return NextResponse.json({
        success: true,
        message: "验证码已发送，请查收邮箱。",
      });
    }

    if (!passwordValue) {
      return NextResponse.json({ message: "密码不能为空" }, { status: 400 });
    }

    if (passwordValue.length < 6) {
      return NextResponse.json({ message: "密码至少需要6个字符" }, { status: 400 });
    }

    const normalizedCode = typeof code === "string" ? code.trim() : "";
    if (!/^\d{6}$/.test(normalizedCode)) {
      return NextResponse.json(
        { message: "请输入6位邮箱验证码" },
        { status: 400 },
      );
    }

    const codeRow = await prisma.systemSettings.findUnique({
      where: { key: registerCodeKey(normalizedEmail) },
      select: { value: true },
    });
    const codePayload = parseRegisterCode(codeRow?.value ?? "");
    if (
      !codePayload ||
      codePayload.email !== normalizedEmail ||
      codePayload.code !== normalizedCode ||
      codePayload.expiresAt < Date.now()
    ) {
      return NextResponse.json({ message: "验证码无效或已过期" }, { status: 400 });
    }

    let trimmedNickname: string | null = null;
    if (typeof nickname === "string" && nickname.trim().length > 0) {
      const n = nickname.trim();
      if (n.length > 20) {
        return NextResponse.json({ message: "昵称最多20个字符" }, { status: 400 });
      }
      trimmedNickname = n;
    }

    const passwordHash = await bcrypt.hash(passwordValue, 12);

    let inviterId: string | null = null;
    if (inviteCodeValue) {
      const inviter = await prisma.user.findUnique({
        where: { inviteCode: inviteCodeValue },
      });
      inviterId = inviter?.id ?? null;

      // Pre-flight rate check at registration time. We still allow the
      // registration so a legit invitee isn't blocked, but the reward will
      // be skipped on first login if the inviter is over the cap.
      if (inviterId) {
        const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const recentCount = await prisma.user.count({
          where: {
            invitedBy: inviterId,
            inviteRewardClaimed: true,
            inviteRewardClaimedAt: { gte: since },
          },
        });
        if (recentCount >= INVITE_DAILY_LIMIT) {
          // Drop the invite link — the user is created without `invitedBy`
          // so no reward will ever fire from this registration.
          inviterId = null;
        }
      }
    }

    const user = existing
      ? await prisma.user.update({
          where: { id: existing.id },
          data: {
            passwordHash,
            name: trimmedNickname,
            emailVerified: new Date(),
            verificationToken: null,
            verificationTokenExpiry: null,
          },
        })
      : await prisma.user.create({
          data: {
            email: normalizedEmail,
            passwordHash,
            name: trimmedNickname,
            inviteCode: generateInviteCode(),
            invitedBy: inviterId,
            points: REGISTER_BONUS_POINTS,
            emailVerified: new Date(),
            verificationToken: null,
            verificationTokenExpiry: null,
          },
        });

    if (!existing) {
      await prisma.pointsHistory.create({
        data: {
          userId: user.id,
          amount: REGISTER_BONUS_POINTS,
          type: "initial",
          remark: "New user registration bonus",
        },
      });
    }

    // NOTE: Invite rewards (inviter +50, invitee +20) are NO LONGER paid here.
    // They are claimed on the invitee's first successful login, gated by:
    //   - email verified
    //   - account age >= MIN_ACCOUNT_AGE_MS
    //   - inviter's 24h reward count < INVITE_DAILY_LIMIT
    // See src/lib/auth.ts → onFirstLoginInviteClaim.

    await prisma.systemSettings.deleteMany({
      where: { key: registerCodeKey(normalizedEmail) },
    });

    return Response.json({
      success: true,
      message: "注册成功，请登录。",
      needsVerification: false,
      email: normalizedEmail,
    });
  } catch (error) {
    console.error("Registration error:", error);
    return NextResponse.json({ message: "注册失败" }, { status: 500 });
  }
}
