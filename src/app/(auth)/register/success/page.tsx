import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Mail } from "lucide-react";

export default function RegisterSuccessPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link href="/" className="inline-flex items-center gap-2">
            <div className="w-12 h-12 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-xl flex items-center justify-center">
              <span className="text-white text-2xl">📺</span>
            </div>
            <span className="text-2xl font-semibold text-gray-900">msgFlowWeb</span>
          </Link>
        </div>

        <Card className="p-8">
          <div className="text-center">
            <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <Mail className="w-8 h-8 text-green-600" />
            </div>
            <h1 className="text-xl font-semibold text-gray-900 mb-2">注册成功！</h1>
            <p className="text-gray-500 mb-6">
              我们已向您的邮箱发送了一封验证邮件，请点击邮件中的链接激活您的账号。
            </p>
            <p className="text-sm text-gray-400 mb-6">
              如果没有收到邮件，请检查垃圾邮件文件夹。
            </p>
            <Link href="/login">
              <Button className="w-full">返回登录</Button>
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}