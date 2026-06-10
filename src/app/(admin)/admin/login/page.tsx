"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ShieldCheck } from "lucide-react";

function formatRetry(seconds: number): string {
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.ceil(seconds / 60)} 分钟`;
}

export default function AdminLoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });

      if (res.ok) {
        const requestedNext = new URLSearchParams(window.location.search).get("next") || "/admin/dashboard";
        const nextPath =
          requestedNext.startsWith("/admin") && !requestedNext.startsWith("/admin/login")
            ? requestedNext
            : "/admin/dashboard";
        window.location.assign(nextPath);
      } else if (res.status === 429) {
        const data = await res.json().catch(() => null);
        const retryAfter = Number(data?.retryAfter ?? res.headers.get("Retry-After") ?? 900);
        setError(`尝试过于频繁，请 ${formatRetry(retryAfter)} 后再试`);
      } else {
        setError("用户名或密码错误");
      }
    } catch {
      setError("发生错误");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-paper text-ink">
      <div className="mx-auto flex min-h-screen w-full max-w-5xl flex-col justify-center px-4 py-8 sm:px-6 lg:px-8">
        <div className="mb-8 border-b-2 border-ink pb-4">
          <Link href="/" className="inline-flex items-baseline gap-2">
            <span className="font-serif-cn text-3xl font-black leading-none tracking-tight">海鲸</span>
            <span className="font-mono text-xs uppercase tracking-widest text-ink-mute">Admin Console</span>
          </Link>
        </div>

        <div className="grid gap-8 lg:grid-cols-[1fr_420px] lg:items-end">
          <section className="hidden border-t border-ink pt-5 lg:block">
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink-mute">
              Private operations desk
            </p>
            <h1 className="mt-4 max-w-xl font-serif-cn text-5xl font-black leading-tight tracking-tight">
              内容源、订阅和用户状态在这里集中处理。
            </h1>
            <p className="mt-5 max-w-md font-serif-cn text-sm leading-7 text-ink-mute">
              登录失败会被按访问来源和账号组合限流。请使用管理员账号进入后台。
            </p>
          </section>

          <section className="border border-ink bg-paper">
            <div className="border-b border-ink bg-paper-tint px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center border border-ink bg-paper">
                  <ShieldCheck className="h-5 w-5 text-ft-red" />
                </div>
                <div>
                  <h2 className="font-serif-cn text-xl font-bold leading-tight">管理员登录</h2>
                  <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
                    protected access
                  </p>
                </div>
              </div>
            </div>

          <form onSubmit={handleSubmit} className="space-y-4 p-5">
            {error && (
              <div className="border border-ft-red/40 bg-red-50 px-3 py-2.5 font-serif-cn text-sm text-ft-red" role="alert">
                {error}
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="username" className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                用户名 · Username
              </Label>
              <Input
                id="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
                className="h-11 rounded-none border-ink/25 bg-paper"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password" className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                密码 · Password
              </Label>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
                className="h-11 rounded-none border-ink/25 bg-paper"
              />
            </div>
            <Button
              type="submit"
              className="h-11 w-full rounded-none bg-ink font-mono text-xs uppercase tracking-widest text-paper hover:bg-ink-soft"
              disabled={loading}
            >
              {loading ? "登录中..." : "登录"}
            </Button>
          </form>
          </section>
        </div>
      </div>
    </div>
  );
}
