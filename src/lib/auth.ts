import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { claimInviteReward } from "@/lib/inviteClaim";

// How often to re-check the user's isActive flag (and re-cache in JWT).
// Short enough to kick a disabled user out within this window; long enough
// to avoid one DB hit per request.
const ACTIVE_CHECK_TTL_MS = 60 * 1000;
// Same TTL for isVip — admin can flip the flag and the change is picked up
// within this window. Aligned with ACTIVE_CHECK_TTL_MS so they re-fetch
// together (one DB hit instead of two).
const VIP_CHECK_TTL_MS = 60 * 1000;

function isVipActive(isVip: boolean | undefined, expiresAt: Date | null | undefined): boolean {
  if (!isVip) return false;
  if (expiresAt && expiresAt.getTime() <= Date.now()) return false;
  return true;
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  providers: [
    Credentials({
      name: "credentials",
      credentials: {
        identifier: { label: "Username or Email", type: "text" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        const rawCredentials = credentials as Record<string, unknown> | undefined;
        const rawIdentifier = rawCredentials?.identifier ?? rawCredentials?.email;
        const rawPassword = rawCredentials?.password;
        if (typeof rawIdentifier !== "string" || typeof rawPassword !== "string") {
          return null;
        }

        const identifier = rawIdentifier.trim();
        const normalizedEmail = identifier.toLowerCase();
        const password = rawPassword;

        const user = identifier.includes("@")
          ? await prisma.user.findFirst({
              where: { email: { equals: normalizedEmail, mode: "insensitive" } },
            })
          : await prisma.user.findFirst({ where: { name: identifier } });

        if (!user || !user.passwordHash) {
          return null;
        }

        if (!user.isActive) {
          // Disabled by admin — refuse sign-in.
          throw new Error("Account disabled");
        }

        if (!user.emailVerified) {
          throw new Error("Email not verified");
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
      },
    }),
  ],
  callbacks: {
    async signIn() {
      return true;
    },
    async jwt({ token, user, trigger }) {
      if (user) {
        token.id = user.id;
      }

      // Re-validate isActive on first login, then throttled to once per
      // ACTIVE_CHECK_TTL_MS. Also fires on explicit session updates so an
      // admin can flip the flag and the change is picked up within a minute.
      const now = Date.now();
      const lastCheck = (token.activeCheckAt as number | undefined) ?? 0;
      if (
        token.id &&
        (user || trigger === "update" || now - lastCheck > ACTIVE_CHECK_TTL_MS)
      ) {
        const fresh = await prisma.user.findUnique({
          where: { id: token.id as string },
          select: { isActive: true, isVip: true, vipExpiresAt: true, role: true },
        });
        // role 也要跟着走 —— 应用内管理员（能改判信号分类）靠它判定
        token.role = fresh?.role ?? "user";
        token.isActive = fresh?.isActive ?? false;
        token.isVip = isVipActive(fresh?.isVip, fresh?.vipExpiresAt);
        token.vipExpiresAt = fresh?.vipExpiresAt?.toISOString() ?? null;
        token.activeCheckAt = now;

        // On the very first JWT creation (user object present), also try
        // to claim the deferred invite reward. Best-effort — failures are
        // logged and never block sign-in.
        if (user) {
          try {
            const result = await claimInviteReward(token.id as string);
            if (result.claimed) {
              console.log(
                `[invite] reward claimed for ${token.id}: inviter+${result.inviterRewarded}, invitee+${result.inviteeRewarded}`
              );
            }
          } catch (e) {
            console.error("[invite] claim failed:", e);
          }
        }
      }

      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.isActive = (token.isActive as boolean | undefined) ?? true;
        session.user.isVip = (token.isVip as boolean | undefined) ?? false;
        session.user.vipExpiresAt = (token.vipExpiresAt as string | null | undefined) ?? null;
        session.user.role = (token.role as string | undefined) ?? "user";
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
