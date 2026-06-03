import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { claimInviteReward } from "@/lib/inviteClaim";

// How often to re-check the user's isActive flag (and re-cache in JWT).
// Short enough to kick a disabled user out within this window; long enough
// to avoid one DB hit per request.
const ACTIVE_CHECK_TTL_MS = 60 * 1000;

export const { handlers, signIn, signOut, auth } = NextAuth({
  providers: [
    Credentials({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) {
          return null;
        }

        const email = credentials.email as string;
        const password = credentials.password as string;

        const user = await prisma.user.findUnique({
          where: { email },
        });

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
          select: { isActive: true },
        });
        token.isActive = fresh?.isActive ?? false;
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
