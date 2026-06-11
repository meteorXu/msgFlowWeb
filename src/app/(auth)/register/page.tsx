"use client";

import { useEffect, useRef, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Script from "next/script";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Gift, Sparkles } from "lucide-react";
import { EmailInput } from "../_components/EmailInput";
import { Brand } from "@/components/brand";
import { validateUsernamePolicy } from "@/lib/username-policy";

const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          callback: (token: string) => void;
          "expired-callback": () => void;
          "error-callback": () => void;
        },
      ) => string;
      reset?: (widgetId?: string) => void;
    };
  }
}

function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const inviteCode = searchParams.get("code") || "";
  const nextUrl = searchParams.get("next") || "";
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaError, setCaptchaError] = useState("");
  const [turnstileReady, setTurnstileReady] = useState(false);
  const turnstileRef = useRef<HTMLDivElement>(null);
  const turnstileWidgetId = useRef<string | null>(null);

  useEffect(() => {
    if (!turnstileSiteKey || !turnstileReady || !turnstileRef.current || !window.turnstile) {
      return;
    }
    if (turnstileWidgetId.current) return;

    turnstileWidgetId.current = window.turnstile.render(turnstileRef.current, {
      sitekey: turnstileSiteKey,
      callback: (token: string) => {
        setCaptchaToken(token);
        setCaptchaError("");
      },
      "expired-callback": () => setCaptchaToken(""),
      "error-callback": () => {
        setCaptchaToken("");
        setCaptchaError("人机验证失败，请刷新后重试");
      },
    });
  }, [turnstileReady]);

  function resetCaptcha() {
    if (!turnstileSiteKey) return;
    setCaptchaToken("");
    if (turnstileWidgetId.current) {
      window.turnstile?.reset?.(turnstileWidgetId.current);
    }
  }

  async function handleSendCode() {
    setError("");
    if (!email) {
      setError("请输入邮箱地址");
      return;
    }

    const usernamePolicy = validateUsernamePolicy(username);
    if (!usernamePolicy.ok) {
      setError(usernamePolicy.message || "用户名不可用");
      return;
    }

    if (password.length < 6) {
      setError("请先设置至少6个字符的密码");
      return;
    }

    if (turnstileSiteKey && !captchaToken) {
      setError("请先完成人机验证");
      return;
    }

    setSendingCode(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send-code", email, username, password, captchaToken }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "验证码发送失败");
        resetCaptcha();
        return;
      }
      setCodeSent(true);
      setError("");
      resetCaptcha();
    } catch {
      setError("验证码发送失败");
      resetCaptcha();
    } finally {
      setSendingCode(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (password.length < 6) {
      setError("密码至少需要6个字符");
      return;
    }

    const usernamePolicy = validateUsernamePolicy(username);
    if (!usernamePolicy.ok) {
      setError(usernamePolicy.message || "用户名不可用");
      return;
    }

    if (!/^\d{6}$/.test(code.trim())) {
      setError("请输入邮箱收到的6位验证码");
      return;
    }

    setLoading(true);

    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          username,
          code,
          password,
          inviteCode: inviteCode || undefined,
        }),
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
          setError("该邮箱已注册，请直接登录");
        } else {
          setError(data.message || "注册失败");
        }
      } else {
        const callback = nextUrl ? `&callbackUrl=${encodeURIComponent(nextUrl)}` : "";
        router.push(`/login?registered=1${callback}`);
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
      <p className="text-sm text-gray-500 text-center mb-6">加入海鲸 · Whale，接入盘前策略与机构情报流</p>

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
          <EmailInput value={email} onChange={(value) => {
            setEmail(value);
            setCodeSent(false);
          }} />
          <div className="space-y-2">
            <Label htmlFor="username">用户名</Label>
            <Input
              id="username"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value.replace(/\s/g, ""));
                setCodeSent(false);
              }}
              required
              maxLength={20}
              className="h-10"
              placeholder="3-20位字母、数字或下划线"
              autoComplete="username"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">设置密码</Label>
            <Input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="h-10"
              placeholder="至少6个字符"
              autoComplete="new-password"
            />
          </div>
          {turnstileSiteKey && (
            <>
              <Script
                src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
                strategy="afterInteractive"
                onLoad={() => setTurnstileReady(true)}
              />
              <div ref={turnstileRef} className="min-h-[65px]" />
              {captchaError && <p className="text-xs text-red-600">{captchaError}</p>}
            </>
          )}
          <Button
            type="button"
            variant="outline"
            className="w-full h-10"
            onClick={handleSendCode}
            disabled={sendingCode || !email || !username || password.length < 6 || Boolean(turnstileSiteKey && !captchaToken)}
          >
            {sendingCode ? "发送中..." : codeSent ? "重新发送验证码" : "发送邮箱验证码"}
          </Button>
          {codeSent && (
            <p className="text-xs text-emerald-700">验证码已发送，请在15分钟内回填。</p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="code">邮箱验证码</Label>
          <Input
            id="code"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            required
            className="h-10 text-center font-mono tracking-[0.35em]"
            placeholder="6位验证码"
          />
        </div>
        <Button type="submit" className="w-full h-10" disabled={loading}>
          {loading ? "创建中..." : "注册"}
        </Button>
      </form>

      <div className="mt-4 rounded-lg bg-blue-50 p-3 text-sm text-blue-700">
        <p className="flex items-start gap-2 leading-6">
          <Sparkles className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <span className="min-w-0">
            新用户注册即送 <strong className="whitespace-nowrap">50 积分</strong>，邀请好友再获{" "}
            <strong className="whitespace-nowrap">50 积分</strong>！
          </span>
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
          <Link href="/" className="inline-flex justify-center">
            <Brand size="lg" />
          </Link>
        </div>

        <Suspense fallback={<div className="animate-pulse h-96 bg-gray-100 rounded-lg" />}>
          <RegisterForm />
        </Suspense>
      </div>
    </div>
  );
}
