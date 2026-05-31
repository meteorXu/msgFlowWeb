import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Feishu from "next-auth/providers/feishu";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";

export const { handlers, signIn, signOut, auth } = NextAuth({
  providers: [
    Feishu({
      clientId: process.env.FEISHU_APP_ID,
      clientSecret: process.env.FEISHU_APP_SECRET,
    }),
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

        // Check if email is verified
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
    async signIn({ user, account, profile }) {
      if (account?.provider === "feishu") {
        // For Feishu OAuth, auto-create or update user
        if (user.email) {
          const existingUser = await prisma.user.findUnique({
            where: { email: user.email },
          });

          if (!existingUser) {
            // Create new user from Feishu OAuth
            const inviteCode = Math.random().toString(36).substring(2, 8).toUpperCase();
            await prisma.user.create({
              data: {
                email: user.email,
                name: user.name || user.email,
                passwordHash: null, // No password for OAuth users
                inviteCode,
                points: 100,
                emailVerified: new Date(), // Auto-verify OAuth users
              },
            });
          }
        }
      }
      return true;
    },
    jwt({ token, user, account }) {
      if (user) {
        token.id = user.id;
      }
      if (account?.provider === "feishu") {
        token.feishu = true;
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