import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";

function generateInviteCode(): string {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  providers: [
    Credentials({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        isRegister: { label: "Is Register", type: "text" },
        inviteCode: { label: "Invite Code", type: "text" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) {
          return null;
        }

        const email = credentials.email as string;
        const password = credentials.password as string;
        const isRegister = credentials.isRegister as string;
        const inviteCode = credentials.inviteCode as string | undefined;

        if (isRegister === "true") {
          const existing = await prisma.user.findUnique({
            where: { email },
          });

          if (existing) {
            throw new Error("Email already registered");
          }

          const passwordHash = await bcrypt.hash(password, 12);
          const newInviteCode = generateInviteCode();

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

          return {
            id: user.id,
            email: user.email,
            name: user.name,
          };
        } else {
          const user = await prisma.user.findUnique({
            where: { email },
          });

          if (!user || !user.passwordHash) {
            return null;
          }

          const valid = await bcrypt.compare(password, user.passwordHash);
          if (!valid) {
            return null;
          }

          return {
            id: user.id,
            email: user.email,
            name: user.name,
          };
        }
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.id = user.id;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
      }
      return session;
    },
  },
  pages: {
    signIn: "/login",
  },
  session: {
    strategy: "jwt",
    maxAge: 7 * 24 * 60 * 60,
  },
});