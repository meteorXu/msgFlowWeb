import { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { generateVerificationToken, sendVerificationEmail } from "@/lib/email";

function generateInviteCode(): string {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

export async function POST(req: NextRequest) {
  try {
    const { email, password, inviteCode } = await req.json();

    if (!email || !password) {
      return new Response("Email and password are required", { status: 400 });
    }

    if (password.length < 6) {
      return new Response("Password must be at least 6 characters", { status: 400 });
    }

    const existing = await prisma.user.findUnique({
      where: { email },
    });

    if (existing) {
      return new Response("Email already registered", { status: 400 });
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
    }

    const user = await prisma.user.create({
      data: {
        email,
        passwordHash,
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

    if (inviterId) {
      await prisma.user.update({
        where: { id: inviterId },
        data: { points: { increment: 50 } },
      });
      await prisma.pointsHistory.create({
        data: {
          userId: inviterId,
          amount: 50,
          type: "invite_reward",
          remark: `Invited ${email}`,
        },
      });

      await prisma.user.update({
        where: { id: user.id },
        data: { points: { increment: 20 } },
      });
      await prisma.pointsHistory.create({
        data: {
          userId: user.id,
          amount: 20,
          type: "invite_reward",
          remark: "Used invitation code",
        },
      });
    }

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
    return new Response("Registration failed", { status: 500 });
  }
}
