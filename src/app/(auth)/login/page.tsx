"use client";

import { Suspense, useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Brand } from "@/components/brand";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get("callbackUrl") || "/dashboard";
  const [identifier, setIdentifier] = useState("");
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
        identifier,
        password,
        redirect: false,
      });

      if (result?.error) {
        if (result.error === "Email not verified") {
          setError("请先验证您的邮箱");
        } else if (result.error === "Account disabled") {
          setError("账号已停用，请联系管理员");
        } else {
          setError("用户名、邮箱或密码错误");
        }
      } else {
        router.push(callbackUrl);
        router.refresh();
      }
    } catch {
      setError("发生错误");
    } finally {
      setLoading(false);
    }
  }

  async function handleResendVerification() {
    if (!identifier || !identifier.includes("@")) {
      setError("请先输入邮箱地址");
      return;
    }

    setResending(true);
    try {
      const res = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: identifier }),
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

  const canResendVerification = identifier.includes("@") && !resent;

  return (
    <Card className="p-8">
      <h1 className="mb-6 text-center text-xl font-semibold text-gray-900">欢迎登录</h1>

      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="space-y-2 rounded-lg bg-red-50 p-3 text-sm text-red-600">
            <div>{error}</div>
            {canResendVerification && (
              <button
                type="button"
                onClick={handleResendVerification}
                disabled={resending}
                className="text-xs text-blue-600 underline hover:text-blue-700 disabled:opacity-50"
              >
                {resending ? "发送中..." : "未收到验证邮件？点击重发"}
              </button>
            )}
            {resent && <div className="text-xs text-green-600">验证邮件已发送，请查收。</div>}
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="identifier">用户名或邮箱</Label>
          <Input
            id="identifier"
            type="text"
            placeholder="用户名 / your@email.com"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value.trim())}
            required
            className="h-10"
            autoComplete="username"
          />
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
            autoComplete="current-password"
          />
        </div>

        <Button type="submit" className="h-10 w-full" disabled={loading}>
          {loading ? "登录中..." : "登录"}
        </Button>
      </form>

      <div className="mt-6 text-center text-sm">
        <Link href="/forgot-password" className="text-gray-500 hover:text-gray-700 hover:underline">
          忘记密码？
        </Link>
        <span className="mx-2 text-gray-300">|</span>
        还没有账号？{" "}
        <Link href="/register" className="font-medium text-blue-600 hover:underline">
          立即注册
        </Link>
      </div>
    </Card>
  );
}

export default function LoginPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <Link href="/" className="inline-flex justify-center">
            <Brand size="lg" />
          </Link>
        </div>

        <Suspense fallback={<div className="h-96 animate-pulse rounded-lg bg-gray-100" />}>
          <LoginForm />
        </Suspense>
      </div>
    </div>
  );
}
