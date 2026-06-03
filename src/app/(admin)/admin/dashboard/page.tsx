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

export const dynamic = "force-dynamic";

// Render the date in the site timezone (Asia/Shanghai) so the masthead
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
        select: { id: true, email: true, createdAt: true, points: true },
      }),
    ]);

  const stats = [
    { label: "Users · 用户", value: userCount, icon: Users, href: "/admin/users" },
    { label: "Channels · 频道", value: channelCount, icon: MessageSquare, href: "/admin/channels" },
    { label: "Subscriptions · 订阅", value: subscriptionCount, icon: Gift, href: "/admin/users" },
    { label: "Messages · 消息", value: messageCount, icon: FileText, href: "/admin/channels" },
  ];

  const sections = [
    { label: "频道管理", desc: "添加、编辑或删除频道，配置订阅费用", icon: MessageSquare, href: "/admin/channels" },
    { label: "用户管理", desc: "查看和管理用户账户，修改积分余额", icon: UserCog, href: "/admin/users" },
    { label: "访问分析", desc: "页面热度、停留时长、用户分布", icon: Activity, href: "/admin/analytics" },
    { label: "系统设置", desc: "配置系统参数", icon: Settings, href: "/admin/settings" },
  ];

  return (
    <div className="w-full bg-paper text-ink">
      {/* Masthead */}
      <header className="border-b-2 border-ink pb-4 mb-6">
        <div className="flex items-end justify-between mb-3">
          <div className="flex items-baseline gap-3">
            <span className="text-ft-red font-display italic text-2xl font-black leading-none">
              The
            </span>
            <h1 className="font-serif-cn text-5xl md:text-6xl font-black tracking-tight leading-none">
              编辑部
            </h1>
            <span className="font-display italic text-ft-red text-2xl font-black leading-none">
              Desk
            </span>
          </div>
          <p className="font-serif-cn text-xs text-ink-mute hidden sm:block">
            {ISSUE_DATE}
          </p>
        </div>
        <div className="flex items-center justify-between border-t border-b border-ink py-2">
          <p className="font-serif-cn text-sm text-ink-soft">
            系统总览 · 全站关键数据与人员
          </p>
          <p className="font-mono text-[11px] text-ink-mute uppercase tracking-wider">
            Admin · v0.1
          </p>
        </div>
      </header>

      {/* Dateline stats — 4 columns divided by vertical rules */}
      <section className="mb-10 grid grid-cols-2 lg:grid-cols-4 border-y border-ink divide-y lg:divide-y-0 lg:divide-x divide-ink">
        {stats.map((s) => {
          const Icon = s.icon;
          return (
            <Link
              key={s.label}
              href={s.href}
              className="py-5 md:py-6 md:px-6 first:md:pl-0 last:md:pr-0 group hover:bg-paper-tint transition-colors"
            >
              <div className="flex items-center justify-between mb-2">
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
                  {s.label}
                </p>
                <Icon className="w-3.5 h-3.5 text-ink-pale" />
              </div>
              <p className="font-display text-4xl md:text-5xl font-black leading-none">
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
              className="group block border-b border-ink/15 hover:bg-paper-tint transition-colors"
            >
              <div className="grid grid-cols-12 gap-4 py-5 items-center">
                <div className="col-span-1 flex items-center justify-center">
                  <Icon className="w-5 h-5 text-ink-mute" strokeWidth={1.5} />
                </div>
                <div className="col-span-9">
                  <h3 className="font-serif-cn text-lg font-bold text-ink leading-tight mb-0.5">
                    {s.label}
                  </h3>
                  <p className="font-serif-cn text-xs text-ink-mute">
                    {s.desc}
                  </p>
                </div>
                <div className="col-span-2 flex justify-end">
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
          最新读者 · Latest Signups
        </h2>
      </div>

      <div className="border-t border-ink">
        {recentUsers.length === 0 ? (
          <div className="border-b border-ink/15 py-12 text-center">
            <p className="font-display italic text-2xl text-ink-mute">No Subscribers</p>
          </div>
        ) : (
          recentUsers.map((u, idx) => {
            const num = String(idx + 1).padStart(2, "0");
            return (
              <Link
                key={u.id}
                href={`/admin/users/${u.id}`}
                className="grid grid-cols-12 gap-4 py-4 px-1 border-b border-ink/15 hover:bg-paper-tint transition-colors"
              >
                <span className="col-span-1 font-display italic text-2xl text-ink leading-none">
                  {num}
                </span>
                <div className="col-span-7">
                  <p className="font-serif-cn text-base font-medium text-ink truncate">
                    {u.email}
                  </p>
                </div>
                <div className="col-span-2 font-mono text-sm text-ink-soft tabular-nums">
                  {u.points.toLocaleString()} <span className="text-ink-mute text-xs">pts</span>
                </div>
                <div className="col-span-2 font-mono text-xs text-ink-mute tabular-nums text-right">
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
