"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  LayoutDashboard,
  ListChecks,
  LogOut,
  MessageSquare,
  Settings,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/admin/dashboard", label: "总览", short: "总览", icon: LayoutDashboard },
  { href: "/admin/channels", label: "资源", short: "资源", icon: MessageSquare },
  { href: "/admin/ocr", label: "OCR", short: "OCR", icon: AlertTriangle },
  { href: "/admin/paper-candidates", label: "待确认", short: "待确认", icon: ListChecks },
  { href: "/admin/users", label: "用户", short: "用户", icon: Users },
  { href: "/admin/analytics", label: "分析", short: "分析", icon: Activity },
  { href: "/admin/settings", label: "设置", short: "设置", icon: Settings },
];

export function AdminNav() {
  const pathname = usePathname();

  return (
    <nav className="flex min-w-0 flex-1 items-center justify-end gap-1 overflow-x-auto pl-3 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const current = pathname === item.href || pathname?.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={current ? "page" : undefined}
            className={cn(
              "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 border px-2.5 font-mono text-[11px] uppercase tracking-wider transition-colors sm:px-3",
              current
                ? "border-ink bg-ink text-paper"
                : "border-transparent text-ink-soft hover:border-ink/20 hover:bg-paper-tint hover:text-ink",
            )}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{item.short}</span>
          </Link>
        );
      })}
      <form action="/api/admin/logout" method="post" className="ml-1 shrink-0">
        <button
          type="submit"
          className="inline-flex h-9 items-center justify-center gap-1.5 border border-transparent px-2.5 font-mono text-[11px] uppercase tracking-wider text-ft-red transition-colors hover:border-ft-red/30 hover:bg-red-50 sm:px-3"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Exit</span>
        </button>
      </form>
    </nav>
  );
}
