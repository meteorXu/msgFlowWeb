import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { redirect } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CopyLinkButton } from "@/components/copy-link-button";
import { Gift, Users, Link2 } from "lucide-react";

export default async function InvitePage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { inviteCode: true, points: true },
  });

  const invitations = await prisma.user.findMany({
    where: { invitedBy: session.user.id },
    select: { email: true, createdAt: true },
  });

  const inviteLink = `${process.env.NEXTAUTH_URL || "http://localhost:3000"}/register?code=${user?.inviteCode}`;

  return (
    <div className="w-full space-y-8">
      {/* Page Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 bg-purple-100 rounded-xl flex items-center justify-center">
            <Gift className="w-6 h-6 text-purple-600" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">邀请好友</h1>
            <p className="text-sm text-gray-500">邀请好友注册，双方都能获得积分奖励</p>
          </div>
        </div>
        <Badge variant="secondary" className="px-4 py-2 text-sm font-normal">
          已邀请 {invitations.length} 位好友
        </Badge>
      </div>

      {/* Invite Code Card */}
      <Card className="p-6">
        <div className="flex items-start gap-4 mb-5">
          <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center flex-shrink-0">
            <Link2 className="w-5 h-5 text-purple-600" />
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="font-medium text-gray-900 mb-2">您的邀请码</h2>
            <div className="bg-gray-50 rounded-lg p-4 text-center mb-4">
              <code className="text-2xl font-bold font-mono text-purple-700">
                {user?.inviteCode}
              </code>
            </div>
            <p className="text-sm text-gray-500 mb-3">
              分享您的邀请码，好友注册后您将获得 <strong className="text-purple-600">+50 积分</strong>
            </p>
            <div className="text-sm">
              <p className="font-medium text-gray-700 mb-1">邀请链接：</p>
              <p className="text-gray-500 break-all bg-gray-50 p-3 rounded-lg text-xs font-mono">
                {inviteLink}
              </p>
            </div>
            <div className="mt-4">
              <CopyLinkButton link={inviteLink} />
            </div>
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 gap-4 pt-4 border-t border-gray-100">
          <div className="text-center p-4 bg-gray-50 rounded-xl">
            <div className="text-2xl font-semibold text-green-600">{invitations.length * 50}</div>
            <p className="text-sm text-gray-500 mt-1">已获得积分</p>
          </div>
          <div className="text-center p-4 bg-gray-50 rounded-xl">
            <div className="text-2xl font-semibold text-purple-600">{invitations.length}</div>
            <p className="text-sm text-gray-500 mt-1">邀请人数</p>
          </div>
        </div>
      </Card>

      {/* Invite Records */}
      <Card className="p-6">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-semibold text-gray-900">邀请记录</h2>
        </div>

        {invitations.length === 0 ? (
          <div className="text-center py-12">
            <div className="w-14 h-14 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <Users className="w-7 h-7 text-gray-400" />
            </div>
            <h3 className="text-base font-medium text-gray-900 mb-1">暂无邀请记录</h3>
            <p className="text-sm text-gray-500">分享您的邀请码给好友开始赚取积分</p>
          </div>
        ) : (
          <div className="space-y-1">
            {invitations.map((invitee) => (
              <div
                key={invitee.email}
                className="flex items-center justify-between p-3 rounded-lg hover:bg-gray-50 transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-purple-100 rounded-full flex items-center justify-center">
                    <span className="text-purple-600 text-sm font-medium">
                      {invitee.email.charAt(0).toUpperCase()}
                    </span>
                  </div>
                  <span className="font-medium text-gray-900">{invitee.email}</span>
                </div>
                <span className="text-sm text-gray-500">
                  {new Date(invitee.createdAt).toLocaleDateString("zh-CN")}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}