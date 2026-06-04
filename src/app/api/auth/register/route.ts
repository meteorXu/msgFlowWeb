import { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { generateVerificationToken, sendVerificationEmail } from "@/lib/email";
import { isDisposableEmail } from "@/lib/disposableEmails";

// Minimum account age (ms) before invite reward becomes claimable.
// 5 minutes is long enough to catch mass-created-and-immediately-logged-in
// bot accounts but short enough to feel instant to real users.
const MIN_ACCOUNT_AGE_MS = 5 * 60 * 1000;

// Per-inviter rate cap: max successful invite rewards paid in a 24h window.
const INVITE_DAILY_LIMIT = 5;

function generateInviteCode(): string {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

export async function POST(req: NextRequest) {
  try {
    const { email, password, nickname, inviteCode } = await req.json();

    if (!email || !password) {
      return NextResponse.json({ message: "邮箱和密码不能为空" }, { status: 400 });
    }

    if (password.length < 6) {
      return NextResponse.json({ message: "密码至少需要6个字符" }, { status: 400 });
    }

    let trimmedNickname: string | null = null;
    if (typeof nickname === "string" && nickname.trim().length > 0) {
      const n = nickname.trim();
      if (n.length > 20) {
        return NextResponse.json({ message: "昵称最多20个字符" }, { status: 400 });
      }
      trimmedNickname = n;
    }

    // Reject disposable / throwaway email domains up front.
    // Bots can register thousands per minute against these — see disposableEmails.ts.
    if (isDisposableEmail(email)) {
      return NextResponse.json(
        { message: "该邮箱域名不被支持，请使用真实邮箱" },
        { status: 400 }
      );
    }

    const existing = await prisma.user.findUnique({
      where: { email },
    });

    if (existing) {
      return NextResponse.json({ message: "该邮箱已被注册" }, { status: 400 });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const newInviteCode = generateInviteCode();
    const verificationToken = generateVerificationToken();

    let inviterId: string | null = null;
    if (inviteCode) {
      const inviter = await prisma.user.findUnique({
        where: { inviteCode: inviteCode.toUpperCase() },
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

    const user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        name: trimmedNickname,
        inviteCode: newInviteCode,
        invitedBy: inviterId,
        points: 100,
        verificationToken,
      },
    });

    await prisma.pointsHistory.create({
      data: {
        userId: user.id,
        amount: 100,
        type: "initial",
        remark: "New user registration bonus",
      },
    });

    // NOTE: Invite rewards (inviter +50, invitee +20) are NO LONGER paid here.
    // They are claimed on the invitee's first successful login, gated by:
    //   - email verified
    //   - account age >= MIN_ACCOUNT_AGE_MS
    //   - inviter's 24h reward count < INVITE_DAILY_LIMIT
    // See src/lib/auth.ts → onFirstLoginInviteClaim.

    // Send verification email
    try {
      await sendVerificationEmail(email, verificationToken);
    } catch (emailError) {
      console.error("Failed to send verification email:", emailError);
      // Don't fail registration if email fails
    }

    return Response.json({
      success: true,
      message: "Registration successful. Please check your email to verify your account.",
      needsVerification: true,
    });
  } catch (error) {
    console.error("Registration error:", error);
    return NextResponse.json({ message: "注册失败" }, { status: 500 });
  }
}
