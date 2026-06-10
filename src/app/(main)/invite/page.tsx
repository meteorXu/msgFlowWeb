import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { redirect } from "next/navigation";
import { Card } from "@/components/ui/card";
import { CopyLinkButton } from "@/components/copy-link-button";
import { Gift, Users, Sparkles, TrendingUp, UserRound } from "lucide-react";

function formatInvitedAt(d: Date) {
  const now = Date.now();
  const diff = now - d.getTime();
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < hour) {
    const m = Math.max(1, Math.floor(diff / minute));
    return `${m} 分钟前`;
  }
  if (diff < day) {
    return `${Math.floor(diff / hour)} 小时前`;
  }
  if (diff < 2 * day) return "昨天";
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前`;
  return d.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

const REWARDS = [
  { label: "你 +50 积分", icon: "★", tone: "from-sky-50 to-white" },
  { label: "好友 +50 积分", icon: "✦", tone: "from-indigo-50 to-white" },
  { label: "终身有效", icon: "∞", tone: "from-amber-50 to-white" },
];

export default async function InvitePage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const [user, invitations] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { inviteCode: true, points: true },
    }),
    prisma.user.findMany({
      where: { invitedBy: session.user.id },
      select: { id: true, name: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const inviteCode = user?.inviteCode ?? "";
  const inviteLink = `${process.env.NEXTAUTH_URL || "http://localhost:3000"}/register?code=${inviteCode}`;
  const earnedPoints = invitations.length * 50;

  return (
    <div className="w-full space-y-6 sm:space-y-8">
      {/* ───────── Editorial hero ───────── */}
      <section
        className="relative overflow-hidden rounded-2xl border border-sky-900/15 bg-gradient-to-br from-sky-50 via-white to-indigo-50/60 shadow-sm"
        aria-label="邀请好友赚积分"
      >
        {/* Decorative grid in the background */}
        <div
          className="absolute inset-0 -z-0 opacity-[0.05] pointer-events-none"
          style={{
            backgroundImage:
              "linear-gradient(to right, #0c4a6e 1px, transparent 1px), linear-gradient(to bottom, #0c4a6e 1px, transparent 1px)",
            backgroundSize: "32px 32px",
            maskImage:
              "radial-gradient(ellipse at top right, black 30%, transparent 75%)",
            WebkitMaskImage:
              "radial-gradient(ellipse at top right, black 30%, transparent 75%)",
          }}
        />

        <div className="relative z-10 px-5 sm:px-10 py-7 sm:py-10">
          {/* Dateline */}
          <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-slate-500 mb-3">
            Referral · 共建社区
          </p>

          {/* Headline */}
          <div className="flex items-baseline gap-3 mb-1.5 flex-wrap">
            <h1 className="text-3xl sm:text-4xl font-black text-slate-900 leading-[0.95] tracking-tight [font-family:var(--font-serif-cn)]">
              邀请好友
            </h1>
            <span className="text-base sm:text-lg text-slate-400 font-light italic tracking-wide [font-family:var(--font-display)]">
              Invite &amp; Earn
            </span>
          </div>

          <p className="text-sm sm:text-base text-slate-600 mb-5">
            把你信赖的频道分享给同好 ·{" "}
            <span className="text-slate-900 font-medium">双方共赢的积分奖励</span>
          </p>

          {/* Reward pills */}
          <div className="flex flex-wrap gap-2 mb-1">
            {REWARDS.map((r) => (
              <span
                key={r.label}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/90 backdrop-blur border border-sky-200/80 text-sky-900 text-sm font-medium shadow-[0_1px_2px_rgba(12,74,110,0.04)]`}
              >
                <span className="text-amber-500 text-base leading-none">{r.icon}</span>
                <span className="[font-family:var(--font-serif-cn)]">{r.label}</span>
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ───────── Stat strip ───────── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <StatCard
          icon={<Users className="w-5 h-5 text-sky-700" />}
          label="已邀请好友"
          value={invitations.length.toString()}
          suffix="位"
        />
        <StatCard
          icon={<TrendingUp className="w-5 h-5 text-emerald-600" />}
          label="累计积分"
          value={`+${earnedPoints}`}
          suffix="分"
          tone="emerald"
        />
        <StatCard
          icon={<Gift className="w-5 h-5 text-amber-600" />}
          label="我的积分"
          value={(user?.points ?? 0).toString()}
          suffix="分"
          tone="amber"
          className="col-span-2 sm:col-span-1"
        />
      </div>

      {/* ───────── Voucher: invite code + link ───────── */}
      <Card className="overflow-hidden p-0">
        <div className="relative bg-gradient-to-br from-sky-900 via-sky-800 to-indigo-900 px-5 sm:px-8 py-6 sm:py-8 text-white">
          {/* Subtle radial highlight */}
          <div
            className="absolute inset-0 -z-0 opacity-25 pointer-events-none"
            style={{
              backgroundImage:
                "radial-gradient(ellipse 60% 80% at 90% 0%, rgba(255,255,255,0.4) 0%, transparent 60%)",
            }}
          />
          <p className="relative font-mono text-[10px] uppercase tracking-[0.25em] text-sky-200/80 mb-2">
            Your Code
          </p>
          <p className="relative text-xs text-sky-100/90 mb-3 sm:hidden">您的专属邀请码</p>
          <p className="relative text-xs text-sky-100/90 mb-4 hidden sm:block">您的专属邀请码 · 长按 / 点击复制后即可分享</p>

          <div className="relative flex flex-col sm:flex-row sm:items-end gap-4 sm:gap-6">
            <div className="flex-1 min-w-0">
              <code className="block text-3xl sm:text-5xl font-bold tracking-[0.15em] sm:tracking-[0.2em] text-white [font-family:var(--font-display)] break-all">
                {inviteCode}
              </code>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <CopyLinkButton
                link={inviteCode}
                label="复制邀请码"
                copiedLabel="已复制"
                toastMessage="邀请码已复制到剪贴板"
                className="h-10 px-4 text-sm bg-white text-sky-900 hover:bg-sky-50 border-transparent"
              />
              <CopyLinkButton
                link={inviteLink}
                label="复制邀请链接"
                copiedLabel="已复制"
                toastMessage="邀请链接已复制到剪贴板"
                className="h-10 px-4 text-sm bg-transparent text-white border-white/40 hover:bg-white/10 hover:text-white"
              />
            </div>
          </div>
        </div>

        {/* Footer with the raw link */}
        <div className="bg-white px-5 sm:px-8 py-4 border-t border-dashed border-gray-200">
          <p className="font-mono text-[10px] uppercase tracking-widest text-gray-400 mb-1">
            Invite Link
          </p>
          <p className="text-xs sm:text-sm text-gray-600 break-all font-mono">
            {inviteLink}
          </p>
        </div>
      </Card>

      {/* ───────── How it works ───────── */}
      <Card className="p-5 sm:p-6">
        <div className="flex items-center gap-2 mb-4">
          <Sparkles className="w-4 h-4 text-amber-500" />
          <h2 className="text-base sm:text-lg font-semibold text-gray-900">玩法说明</h2>
        </div>
        <ol className="space-y-3 text-sm text-gray-600">
          <Step
            num={1}
            title="分享邀请码或链接"
            desc="把上方的邀请码 / 链接发给你的朋友"
          />
          <Step
            num={2}
            title="好友注册并完成验证"
            desc="对方填入邀请码、激活邮箱后即视为有效邀请"
          />
          <Step
            num={3}
            title="积分自动到账"
            desc={<>你和好友各得 <span className="text-sky-700 font-semibold">+50 积分</span>，可用于订阅频道</>}
          />
        </ol>
      </Card>

      {/* ───────── Invite records ───────── */}
      <Card className="p-5 sm:p-6">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-base sm:text-lg font-semibold text-gray-900">邀请记录</h2>
          <span className="font-mono text-[10px] text-gray-400 uppercase tracking-widest">
            {invitations.length > 0 ? `${invitations.length} entries` : "no entries"}
          </span>
        </div>

        {invitations.length === 0 ? (
          <div className="text-center py-10 sm:py-12">
            <div className="w-14 h-14 bg-sky-50 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <Users className="w-7 h-7 text-sky-600" />
            </div>
            <h3 className="text-base font-medium text-gray-900 mb-1">还没有邀请记录</h3>
            <p className="text-sm text-gray-500">
              复制上方邀请码分享给好友，开始赚取积分
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-gray-100">
            {invitations.map((invitee) => (
              <li
                key={invitee.id}
                className="flex items-center gap-3 sm:gap-4 py-3 first:pt-0 last:pb-0"
              >
                <div className="w-10 h-10 rounded-full bg-sky-50 border border-sky-100 flex items-center justify-center flex-shrink-0">
                  <span className="text-sky-700 text-sm font-semibold [font-family:var(--font-display)]">
                    {(invitee.name?.charAt(0) || "U").toUpperCase()}
                  </span>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <UserRound className="w-3 h-3 text-gray-400 shrink-0" />
                    <span className="font-medium text-sm text-gray-900 truncate">
                      {invitee.name ? `@${invitee.name}` : `用户 ${invitee.id.slice(-6)}`}
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {formatInvitedAt(new Date(invitee.createdAt))}
                  </p>
                </div>
                <span className="text-xs font-medium text-emerald-600 bg-emerald-50 border border-emerald-100 px-2 py-1 rounded-full whitespace-nowrap">
                  +50
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  suffix,
  tone = "sky",
  className = "",
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  suffix?: string;
  tone?: "sky" | "emerald" | "amber";
  className?: string;
}) {
  const ringMap: Record<string, string> = {
    sky: "bg-sky-50 border-sky-100",
    emerald: "bg-emerald-50 border-emerald-100",
    amber: "bg-amber-50 border-amber-100",
  };
  return (
    <Card className={`p-4 sm:p-5 ${className}`}>
      <div className="flex items-center gap-3">
        <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${ringMap[tone]}`}>
          {icon}
        </div>
        <div className="min-w-0">
          <p className="text-xs text-gray-500 leading-tight">{label}</p>
          <p className="text-xl sm:text-2xl font-semibold text-gray-900 leading-tight mt-0.5">
            {value}
            {suffix && (
              <span className="text-xs text-gray-400 font-normal ml-1">{suffix}</span>
            )}
          </p>
        </div>
      </div>
    </Card>
  );
}

function Step({
  num,
  title,
  desc,
}: {
  num: number;
  title: string;
  desc: React.ReactNode;
}) {
  return (
    <li className="flex items-start gap-3">
      <span className="w-6 h-6 rounded-full bg-sky-900 text-white text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5 [font-family:var(--font-display)]">
        {num}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-gray-900">{title}</p>
        <p className="text-sm text-gray-500 mt-0.5">{desc}</p>
      </div>
    </li>
  );
}
