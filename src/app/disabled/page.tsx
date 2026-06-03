"use client";

import { signOut } from "next-auth/react";
import { ShieldOff } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function DisabledPage() {
  return (
    <div className="min-h-screen bg-paper flex items-center justify-center px-4">
      <div className="max-w-md w-full text-center">
        <div className="w-16 h-16 bg-ft-red/10 rounded-2xl flex items-center justify-center mx-auto mb-6">
          <ShieldOff className="w-8 h-8 text-ft-red" />
        </div>
        <h1 className="font-serif-cn text-3xl font-black tracking-tight text-ink mb-3">
          账号已停用
        </h1>
        <p className="font-serif-cn text-base text-ink-soft mb-2">
          您的账号已被管理员停用。
        </p>
        <p className="font-serif-cn text-sm text-ink-mute mb-8">
          如需恢复访问权限，请联系客服或管理员。
        </p>
        <Button
          variant="outline"
          onClick={() => signOut({ callbackUrl: "/login" })}
        >
          退出登录
        </Button>
      </div>
    </div>
  );
}
