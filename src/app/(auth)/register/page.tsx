"use client";

import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Gift, Sparkles } from "lucide-react";

function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const inviteCode = searchParams.get("code") || "";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (password !== confirmPassword) {
      setError("两次密码输入不一致");
      return;
    }

    if (password.length < 6) {
      setError("密码至少需要6个字符");
      return;
    }

    setLoading(true);

    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, inviteCode: inviteCode || undefined }),
      });

      let data;
      const contentType = res.headers.get("content-type");
      if (contentType?.includes("application/json")) {
        data = await res.json();
      } else {
        data = { message: await res.text() };
      }

      if (!res.ok) {
        if (data.message === "该邮箱已被注册") {
          setError("该邮箱已注册，请直接登录或点击下方链接重发验证邮件");
        } else {
          setError(data.message || "注册失败");
        }
      } else {
        router.push("/register/success");
      }
    } catch {
      setError("发生错误");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="p-8">
      <h1 className="text-xl font-semibold text-gray-900 text-center mb-1">创建账号</h1>
      <p className="text-sm text-gray-500 text-center mb-6">加入 信息流动 获取飞书频道内容</p>

      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="bg-red-50 text-red-600 text-sm p-3 rounded-lg">
            {error}
          </div>
        )}
        {inviteCode && (
          <div className="bg-emerald-50 text-emerald-700 text-sm p-3 rounded-lg flex items-center gap-2">
            <Gift className="w-4 h-4" />
            邀请码已应用: <span className="font-mono font-bold">{inviteCode}</span>
          </div>
        )}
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
            placeholder="至少6个字符"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="confirmPassword">确认密码</Label>
          <Input
            id="confirmPassword"
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            className="h-10"
          />
        </div>
        <Button type="submit" className="w-full h-10" disabled={loading}>
          {loading ? "创建中..." : "注册"}
        </Button>
      </form>

      <div className="mt-4 p-3 bg-blue-50 rounded-lg text-sm text-blue-700">
        <p className="flex items-center gap-1.5">
          <Sparkles className="w-4 h-4" />
          新用户注册即送 <strong>100 积分</strong>，邀请好友再获 <strong>50 积分</strong>！
        </p>
      </div>

      <div className="mt-4 text-center text-sm">
        已有账号？{" "}
        <Link href="/login" className="text-blue-600 hover:underline font-medium">
          立即登录
        </Link>
      </div>
    </Card>
  );
}

export default function RegisterPage() {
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
          <RegisterForm />
        </Suspense>
      </div>
    </div>
  );
}