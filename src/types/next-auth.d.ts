import { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      isActive?: boolean;
      isVip?: boolean;
      vipExpiresAt?: string | null;
    } & DefaultSession["user"];
  }
}
