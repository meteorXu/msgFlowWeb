import { prisma } from "@/lib/db";
import Link from "next/link";
import { LayoutDashboard, MessageSquare, Users, Settings, Bot, LogOut, Activity } from "lucide-react";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="bg-paper border-b-2 border-ink sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">
            <Link href="/admin/dashboard" className="flex items-baseline gap-2">
              <span className="font-display italic text-ft-red text-2xl font-black leading-none">
                The
              </span>
              <span className="font-serif-cn text-2xl font-black tracking-tight leading-none">
                编辑部
              </span>
              <span className="font-display italic text-ft-red text-2xl font-black leading-none">
                Desk
              </span>
            </Link>
            <nav className="flex items-center gap-1">
              <NavLink href="/admin/dashboard" label="总览" icon={LayoutDashboard} />
              <NavLink href="/admin/channels" label="频道" icon={MessageSquare} />
              <NavLink href="/admin/users" label="用户" icon={Users} />
              <NavLink href="/admin/llm-usage" label="LLM" icon={Bot} />
              <NavLink href="/admin/analytics" label="分析" icon={Activity} />
              <NavLink href="/admin/settings" label="设置" icon={Settings} />
              <form action="/api/admin/logout" method="post" className="inline ml-2">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md font-mono text-xs uppercase tracking-widest text-ft-red hover:bg-paper-tint transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Exit
                </button>
              </form>
            </nav>
          </div>
        </div>
      </header>
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {children}
      </main>
    </div>
  );
}

function NavLink({ href, label, icon: Icon }: { href: string; label: string; icon: any }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md font-mono text-xs uppercase tracking-widest text-ink-soft hover:text-ink hover:bg-paper-tint transition-colors"
    >
      <Icon className="w-3.5 h-3.5" />
      {label}
    </Link>
  );
}
