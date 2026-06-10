import { prisma } from "@/lib/db";
import Link from "next/link";
import {
  Users,
  MessageSquare,
  Gift,
  FileText,
  Settings,
  UserCog,
  Activity,
  ArrowUpRight,
} from "lucide-react";
import { BriefGenerateButton } from "./brief-generate-button";

export const dynamic = "force-dynamic";

// Render the date in the site timezone (Asia/Shanghai) so the subheader
// shows the correct day regardless of the server's UTC offset.
const SITE_TZ = "Asia/Shanghai";
const ISSUE_DATE = new Date().toLocaleDateString("zh-CN", {
  timeZone: SITE_TZ,
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "long",
});

export default async function AdminDashboardPage() {
  const [userCount, channelCount, subscriptionCount, messageCount, recentUsers] =
    await Promise.all([
      prisma.user.count(),
      prisma.channel.count(),
      prisma.subscription.count(),
      prisma.message.count(),
      prisma.user.findMany({
        take: 5,
        orderBy: { createdAt: "desc" },
        select: { id: true, email: true, name: true, createdAt: true, points: true },
      }),
    ]);

  const stats = [
    { label: "Users · 用户", value: userCount, icon: Users, href: "/admin/users" },
    { label: "Resources · 资源", value: channelCount, icon: MessageSquare, href: "/admin/channels" },
    { label: "Subscriptions · 订阅", value: subscriptionCount, icon: Gift, href: "/admin/users" },
    { label: "Messages · 消息", value: messageCount, icon: FileText, href: "/admin/channels" },
  ];

  const sections = [
    { label: "资源管理", desc: "维护可订阅信息源，配置费用、权重和同步入口", icon: MessageSquare, href: "/admin/channels" },
    { label: "用户管理", desc: "查看和管理用户账户，修改积分余额", icon: UserCog, href: "/admin/users" },
    { label: "访问分析", desc: "页面热度、停留时长、用户分布", icon: Activity, href: "/admin/analytics" },
    { label: "系统设置", desc: "配置系统参数", icon: Settings, href: "/admin/settings" },
  ];

  return (
    <div className="w-full bg-paper text-ink">
      {/* Page subheader (layout provides the top brand + nav) */}
      <div className="mb-6 border-b-2 border-ink pb-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-ft-red">
              operations desk
            </p>
            <h1 className="mt-2 font-serif-cn text-3xl font-black leading-none tracking-tight md:text-4xl">
              系统总览
            </h1>
          </div>
          <div className="flex flex-col items-start gap-3 sm:items-end">
            <p className="font-serif-cn text-xs text-ink-mute">
              {ISSUE_DATE}
            </p>
            <BriefGenerateButton />
          </div>
        </div>
      </div>

      {/* Dateline stats — 4 columns divided by vertical rules */}
      <section className="mb-10 grid grid-cols-2 border-y border-ink divide-x divide-y divide-ink lg:grid-cols-4 lg:divide-y-0">
        {stats.map((s) => {
          const Icon = s.icon;
          return (
            <Link
              key={s.label}
              href={s.href}
              className="group px-3 py-5 transition-colors hover:bg-paper-tint md:px-6 md:py-6"
            >
              <div className="flex items-center justify-between mb-2">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-mute sm:tracking-[0.2em]">
                  {s.label}
                </p>
                <Icon className="w-3.5 h-3.5 text-ink-pale" />
              </div>
              <p className="font-display text-3xl font-black leading-none sm:text-4xl md:text-5xl">
                {s.value.toLocaleString()}
              </p>
            </Link>
          );
        })}
      </section>

      {/* Section nav */}
      <div className="flex items-baseline justify-between mb-6">
        <h2 className="font-serif-cn text-2xl md:text-3xl font-bold">
          管理 · Sections
        </h2>
      </div>

      <div className="border-t border-ink">
        {sections.map((s) => {
          const Icon = s.icon;
          return (
            <Link
              key={s.label}
              href={s.href}
              className="group block border-b border-ink/15 transition-colors hover:bg-paper-tint"
            >
              <div className="grid grid-cols-[32px_1fr_24px] items-center gap-3 py-5 sm:grid-cols-12 sm:gap-4">
                <div className="flex items-center justify-center sm:col-span-1">
                  <Icon className="w-5 h-5 text-ink-mute" strokeWidth={1.5} />
                </div>
                <div className="min-w-0 sm:col-span-9">
                  <h3 className="font-serif-cn text-lg font-bold text-ink leading-tight mb-0.5">
                    {s.label}
                  </h3>
                  <p className="font-serif-cn text-xs leading-5 text-ink-mute">
                    {s.desc}
                  </p>
                </div>
                <div className="flex justify-end sm:col-span-2">
                  <ArrowUpRight className="w-5 h-5 text-ink-pale group-hover:text-ft-red transition-colors" strokeWidth={1.5} />
                </div>
              </div>
            </Link>
          );
        })}
      </div>

      {/* Recent users */}
      <div className="flex items-baseline justify-between mt-12 mb-6">
        <h2 className="font-serif-cn text-2xl md:text-3xl font-bold">
          最新用户 · Latest Users
        </h2>
      </div>

      <div className="border-t border-ink">
        {recentUsers.length === 0 ? (
          <div className="border-b border-ink/15 py-12 text-center">
            <p className="font-display italic text-2xl text-ink-mute">No Users</p>
          </div>
        ) : (
          recentUsers.map((u, idx) => {
            const num = String(idx + 1).padStart(2, "0");
            return (
              <Link
                key={u.id}
                href={`/admin/users/${u.id}`}
                className="grid grid-cols-[32px_1fr] gap-3 border-b border-ink/15 px-1 py-4 transition-colors hover:bg-paper-tint sm:grid-cols-12 sm:gap-4"
              >
                <span className="font-display italic text-2xl text-ink leading-none sm:col-span-1">
                  {num}
                </span>
                <div className="min-w-0 sm:col-span-7">
                  <p className="font-serif-cn text-base font-medium text-ink truncate">
                    {u.name ? `@${u.name}` : `用户 ${u.id.slice(-6)}`}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-ink-mute sm:hidden">
                    {u.points.toLocaleString()} pts · {new Date(u.createdAt).toLocaleDateString("zh-CN")}
                  </p>
                </div>
                <div className="hidden font-mono text-sm text-ink-soft tabular-nums sm:col-span-2 sm:block">
                  {u.points.toLocaleString()} <span className="text-ink-mute text-xs">pts</span>
                </div>
                <div className="hidden font-mono text-xs text-ink-mute tabular-nums text-right sm:col-span-2 sm:block">
                  {new Date(u.createdAt).toLocaleDateString("zh-CN")}
                </div>
              </Link>
            );
          })
        )}
      </div>

      {/* Footer */}
      <footer className="mt-12 pt-4 border-t border-ink flex items-baseline justify-between">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
          © 编辑部 · Admin Console
        </p>
        <p className="font-display italic text-xs text-ink-mute">
          Stop the press. Then make it better.
        </p>
      </footer>
    </div>
  );
}
