import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { claimInviteReward } from "@/lib/inviteClaim";

const FEISHU_OAUTH_URL = "https://open.feishu.cn/open-apis/authen/v1";

// How often to re-check the user's isActive flag (and re-cache in JWT).
// Short enough to kick a disabled user out within this window; long enough
// to avoid one DB hit per request.
const ACTIVE_CHECK_TTL_MS = 60 * 1000;

async function getFeishuUserInfo(accessToken: string) {
  const response = await fetch(`${FEISHU_OAUTH_URL}/user_info`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  return response.json();
}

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
    {
      id: "feishu",
      name: "Feishu",
      type: "oauth",
      authorization: {
        url: `${FEISHU_OAUTH_URL}/authorize`,
        params: {
          app_id: process.env.FEISHU_OAUTH_APP_ID,
          redirect_uri: `${process.env.NEXTAUTH_URL}/api/auth/callback/feishu`,
        },
      },
      token: `${FEISHU_OAUTH_URL}/oauth/token`,
      userinfo: `${FEISHU_OAUTH_URL}/user_info`,
      clientId: process.env.FEISHU_OAUTH_APP_ID,
      clientSecret: process.env.FEISHU_OAUTH_SECRET,
      profile(profile) {
        return {
          id: profile.open_id,
          name: profile.name || profile.email,
          email: profile.email,
        };
      },
    },
  ],
  callbacks: {
    async signIn({ user, account, profile }) {
      if (account?.provider === "feishu") {
        // For Feishu OAuth, auto-create or update user
        if (user.email) {
          const existingUser = await prisma.user.findUnique({
            where: { email: user.email },
          });

          if (!existingUser) {
            const inviteCode = Math.random().toString(36).substring(2, 8).toUpperCase();
            await prisma.user.create({
              data: {
                email: user.email,
                name: user.name || user.email,
                passwordHash: null,
                inviteCode,
                points: 100,
                emailVerified: new Date(),
              },
            });
          }
        } else if (user.id) {
          // If no email, use open_id as identifier
          const feishuUser = await prisma.user.findFirst({
            where: { name: user.id },
          });

          if (!feishuUser) {
            const inviteCode = Math.random().toString(36).substring(2, 8).toUpperCase();
            await prisma.user.create({
              data: {
                email: `feishu_${user.id}@feishu.local`,
                name: user.name || `Feishu User ${user.id}`,
                passwordHash: null,
                inviteCode,
                points: 100,
                emailVerified: new Date(),
              },
            });
          }
        }
      }
      return true;
    },
    async jwt({ token, user, account, trigger }) {
      if (user) {
        token.id = user.id;
      }
      if (account?.provider === "feishu") {
        token.feishu = true;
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
