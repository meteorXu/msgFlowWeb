"use client";

import { useState, Suspense } from "react";
import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get("callbackUrl") || "/dashboard";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setResent(false);
    setLoading(true);

    try {
      const result = await signIn("credentials", {
        email,
        password,
        redirect: false,
      });

      if (result?.error) {
        if (result.error === "Email not verified") {
          setError("请先验证您的邮箱");
        } else {
          setError("邮箱或密码错误");
        }
      } else {
        // Use window.location for reliable redirect
        window.location.href = callbackUrl;
      }
    } catch {
      setError("发生错误");
    } finally {
      setLoading(false);
    }
  }

  async function handleResendVerification() {
    if (!email) {
      setError("请先输入邮箱地址");
      return;
    }
    setResending(true);
    try {
      const res = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (res.ok) {
        setResent(true);
      } else {
        const data = await res.json();
        setError(data.message || "发送失败");
      }
    } catch {
      setError("发送失败");
    } finally {
      setResending(false);
    }
  }

  return (
    <Card className="p-8">
      <h1 className="text-xl font-semibold text-gray-900 text-center mb-1">欢迎登录</h1>
      <p className="text-sm text-gray-500 text-center mb-6">飞书频道订阅平台</p>

      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="bg-red-50 text-red-600 text-sm p-3 rounded-lg space-y-2">
            <div>{error}</div>
            {error === "邮箱或密码错误" && !resent && (
              <button
                type="button"
                onClick={handleResendVerification}
                disabled={resending}
                className="text-blue-600 underline text-xs hover:text-blue-700 disabled:opacity-50"
              >
                {resending ? "发送中..." : "未收到验证邮件？点击重发"}
              </button>
            )}
            {resent && (
              <div className="text-green-600 text-xs">验证邮件已发送，请查收</div>
            )}
          </div>
        )}
        <Button
          type="button"
          variant="outline"
          className="w-full h-10 border-2 border-blue-500 text-blue-600 hover:bg-blue-50"
          onClick={() => signIn("feishu", { callbackUrl: "/dashboard" })}
        >
          飞书扫码登录
        </Button>
        <div className="relative py-2">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-gray-200" />
          </div>
          <div className="relative flex justify-center text-sm">
            <span className="px-2 bg-white text-gray-500">或使用邮箱登录</span>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="email">邮箱</Label>
          <Input
            id="email"
            type="email"
            placeholder="your@email.com"
            list="email-suggestions"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className="h-10"
          />
          <datalist id="email-suggestions">
            <option value="qq.com" />
            <option value="163.com" />
            <option value="126.com" />
            <option value="gmail.com" />
            <option value="outlook.com" />
            <option value="hotmail.com" />
          </datalist>
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">密码</Label>
          <Input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className="h-10"
          />
        </div>
        <Button type="submit" className="w-full h-10" disabled={loading}>
          {loading ? "登录中..." : "登录"}
        </Button>
      </form>
      <div className="mt-6 text-center text-sm">
        <Link href="/forgot-password" className="text-gray-500 hover:text-gray-700 hover:underline">
          忘记密码？
        </Link>
        <span className="text-gray-300 mx-2">|</span>
        还没有账号？{" "}
        <Link href="/register" className="text-blue-600 hover:underline font-medium">
          立即注册
        </Link>
      </div>
    </Card>
  );
}

export default function LoginPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
      <div className="w-full max-w-md">
        {/* Logo */}
        <div className="text-center mb-8">
          <Link href="/" className="inline-flex items-center gap-2">
            <div className="w-12 h-12 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-xl flex items-center justify-center">
              <img src="/icon-pulse.svg" alt="Logo" className="w-6 h-6" />
            </div>
            <span className="text-2xl font-semibold text-gray-900">信息流动</span>
          </Link>
        </div>

        <Suspense fallback={<div className="animate-pulse h-96 bg-gray-100 rounded-lg" />}>
          <LoginForm />
        </Suspense>
      </div>
    </div>
  );
}