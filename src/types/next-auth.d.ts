import { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      isActive?: boolean;
      isVip?: boolean;
      vipExpiresAt?: string | null;
      /** 应用内管理员 —— 可以改判信号分类 */
      role?: string;
    } & DefaultSession["user"];
  }
}
