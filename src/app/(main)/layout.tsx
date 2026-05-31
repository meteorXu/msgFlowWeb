import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export default async function MainLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  if (!session?.user) {
    redirect("/login");
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { points: true, inviteCode: true },
  });

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200 sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">
            <Link href="/dashboard" className="flex items-center gap-2">
              <div className="w-9 h-9 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-xl flex items-center justify-center">
                <span className="text-white text-lg">📺</span>
              </div>
              <span className="text-xl font-semibold text-gray-900">msgFlowWeb</span>
            </Link>
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="px-3 py-1.5 text-sm font-normal">
                💰 {user?.points || 0} 积分
              </Badge>
              <Link href="/dashboard">
                <Button variant="ghost" size="sm">首页</Button>
              </Link>
              <Link href="/channels">
                <Button variant="ghost" size="sm">频道</Button>
              </Link>
              <Link href="/invite">
                <Button variant="ghost" size="sm">邀请</Button>
              </Link>
            </div>
          </div>
        </div>
      </header>
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {children}
      </main>
    </div>
  );
}