"use client";

import { useEffect, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { CheckCircle, XCircle, Loader2 } from "lucide-react";

function VerifyContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setMessage("缺少验证令牌");
      return;
    }

    fetch(`/api/auth/verify?token=${token}`)
      .then((res) => {
        if (res.ok) {
          setStatus("success");
          setMessage("邮箱验证成功！");
        } else {
          return res.text().then((text) => {
            setStatus("error");
            setMessage(text || "验证失败");
          });
        }
      })
      .catch(() => {
        setStatus("error");
        setMessage("验证失败");
      });
  }, [token]);

  return (
    <Card className="p-8">
      <div className="text-center">
        {status === "loading" && (
          <>
            <Loader2 className="w-16 h-16 text-blue-500 mx-auto mb-4 animate-spin" />
            <h1 className="text-xl font-semibold text-gray-900 mb-2">验证中...</h1>
            <p className="text-gray-500">正在验证您的邮箱地址</p>
          </>
        )}
        {status === "success" && (
          <>
            <CheckCircle className="w-16 h-16 text-green-500 mx-auto mb-4" />
            <h1 className="text-xl font-semibold text-gray-900 mb-2">验证成功！</h1>
            <p className="text-gray-500 mb-6">{message} 现在可以正常登录了。</p>
            <Link href="/login">
              <Button className="w-full">前往登录</Button>
            </Link>
          </>
        )}
        {status === "error" && (
          <>
            <XCircle className="w-16 h-16 text-red-500 mx-auto mb-4" />
            <h1 className="text-xl font-semibold text-gray-900 mb-2">验证失败</h1>
            <p className="text-gray-500 mb-6">{message}</p>
            <Link href="/register">
              <Button className="w-full">重新注册</Button>
            </Link>
          </>
        )}
      </div>
    </Card>
  );
}

export default function VerifyPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link href="/" className="inline-flex items-center gap-2">
            <div className="w-12 h-12 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-xl flex items-center justify-center">
              <span className="text-white text-2xl">📺</span>
            </div>
            <span className="text-2xl font-semibold text-gray-900">海鲸 · Whale</span>
          </Link>
        </div>

        <Suspense fallback={<div className="animate-pulse h-48 bg-gray-100 rounded-lg" />}>
          <VerifyContent />
        </Suspense>
      </div>
    </div>
  );
}