import { redirect } from "next/navigation";
import { ArrowDownCircle, ArrowUpCircle, Coins } from "lucide-react";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";

const TYPE_LABELS: Record<string, string> = {
  initial: "注册赠送",
  invite_reward_inviter: "邀请奖励",
  invite_reward_invitee: "受邀奖励",
  subscription_cost: "订阅扣费",
  subscription_monthly_cost: "月度订阅",
  subscription_annual_cost: "年度订阅",
  subscription_refund: "订阅退款",
  admin_subscription_refund: "后台订阅退款",
  research_vip_annual_cost: "智库 VIP 年费",
  brief_manual_generate: "手动简报",
  admin_adjustment: "后台调整",
};

function formatDate(iso: Date): string {
  return iso.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function PointsHistoryPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const [user, history] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { points: true },
    }),
    prisma.pointsHistory.findMany({
      where: { userId: session.user.id },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        amount: true,
        type: true,
        remark: true,
        createdAt: true,
      },
    }),
  ]);

  return (
    <div className="w-full max-w-3xl mx-auto space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
            Points Ledger
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-gray-950">积分明细</h1>
          <p className="mt-1 text-sm text-gray-500">
            订阅扣费、简报生成、邀请奖励和退款都会记录在这里
          </p>
        </div>
        <Card className="px-4 py-3">
          <div className="flex items-center gap-2">
            <Coins className="h-4 w-4 text-amber-500" />
            <span className="text-sm text-gray-500">当前积分</span>
            <span className="font-mono text-2xl font-semibold tabular-nums">
              {(user?.points ?? 0).toLocaleString()}
            </span>
          </div>
        </Card>
      </header>

      <Card className="overflow-hidden">
        {history.length === 0 ? (
          <div className="py-16 text-center text-sm text-gray-500">暂无积分记录</div>
        ) : (
          <div className="divide-y divide-gray-100">
            {history.map((item) => {
              const positive = item.amount > 0;
              const Icon = positive ? ArrowUpCircle : ArrowDownCircle;
              return (
                <div key={item.id} className="flex items-start gap-3 px-4 py-4 sm:px-5">
                  <div
                    className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                      positive ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-gray-950">
                        {TYPE_LABELS[item.type] ?? item.type}
                      </span>
                      <Badge variant="secondary" className="text-[10px]">
                        {formatDate(item.createdAt)}
                      </Badge>
                    </div>
                    {item.remark && (
                      <p className="mt-1 text-sm text-gray-500 break-words">{item.remark}</p>
                    )}
                  </div>
                  <div
                    className={`font-mono text-base font-semibold tabular-nums ${
                      positive ? "text-emerald-600" : "text-rose-600"
                    }`}
                  >
                    {positive ? "+" : ""}
                    {item.amount}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
