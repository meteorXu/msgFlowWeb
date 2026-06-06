"use client";

import { useState, Suspense } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { EmailInput } from "../_components/EmailInput";

function ForgotPasswordForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);

    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });

      const data = await res.json();

      if (res.ok) {
        setSent(true);
        toast.success("验证码已发送");
      } else {
        toast.error(data.message || "请求失败");
      }
    } catch {
      toast.error("发生错误");
    } finally {
      setLoading(false);
    }
  }

  async function handleReset(e: React.FormEvent) {
    e.preventDefault();

    if (!/^\d{6}$/.test(code.trim())) {
      toast.error("请输入6位验证码");
      return;
    }
    if (password.length < 6) {
      toast.error("密码至少需要6个字符");
      return;
    }
    if (password !== confirmPassword) {
      toast.error("两次密码输入不一致");
      return;
    }

    setResetting(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, code, password }),
      });
      const data = await res.json();
      if (res.ok) {
        toast.success("密码已重置，请登录");
        router.push("/login");
      } else {
        toast.error(data.message || "重置失败");
      }
    } catch {
      toast.error("重置失败");
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
      <div className="w-full max-w-md">
        {/* Logo */}
        <div className="text-center mb-8">
          <Link href="/" className="inline-flex items-center gap-2">
            <div className="w-12 h-12 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-xl flex items-center justify-center">
              <span className="text-white text-2xl">📺</span>
            </div>
            <span className="text-2xl font-semibold text-gray-900">海鲸 · Whale</span>
          </Link>
        </div>

        <Card className="p-8">
          <h1 className="text-xl font-semibold text-gray-900 text-center mb-1">忘记密码</h1>
          <p className="text-sm text-gray-500 text-center mb-6">输入邮箱获取验证码，然后设置新密码</p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <EmailInput value={email} onChange={setEmail} />
            <Button type="submit" className="w-full h-10" disabled={loading}>
              {loading ? "发送中..." : sent ? "重新发送验证码" : "发送邮箱验证码"}
            </Button>
          </form>

          {sent && (
            <form onSubmit={handleReset} className="mt-5 space-y-4 border-t border-gray-100 pt-5">
              <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
                如果该邮箱已注册，验证码已发送。请在15分钟内回填。
              </div>
              <div className="space-y-2">
                <Label htmlFor="resetCode">邮箱验证码</Label>
                <Input
                  id="resetCode"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  className="h-10 text-center font-mono tracking-[0.35em]"
                  placeholder="6位验证码"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="newPassword">新密码</Label>
                <Input
                  id="newPassword"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="h-10"
                  placeholder="至少6个字符"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirmNewPassword">确认密码</Label>
                <Input
                  id="confirmNewPassword"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="h-10"
                  required
                />
              </div>
              <Button type="submit" className="w-full h-10" disabled={resetting}>
                {resetting ? "重置中..." : "重置密码"}
              </Button>
            </form>
          )}
          <div className="mt-6 text-center text-sm">
            <Link href="/login" className="text-gray-500 hover:text-gray-700 hover:underline">
              返回登录
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}

export default function ForgotPasswordPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-gray-50"><div className="animate-pulse">加载中...</div></div>}>
      <ForgotPasswordForm />
    </Suspense>
  );
}
