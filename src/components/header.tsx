"use client";

import { signOut } from "next-auth/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { LogOut, ChevronDown, User, Gift, Zap, ShieldCheck, ReceiptText } from "lucide-react";
import { Brand } from "@/components/brand";
import { cn } from "@/lib/utils";

interface HeaderProps {
  points: number;
  email?: string;
  name?: string | null;
  isVip?: boolean;
}

export default function Header({ points, email, name, isVip = false }: HeaderProps) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  // Display name: 昵称 → 邮箱前缀 → "用户"
  const emailPrefix = email ? email.split("@")[0] : "";
  const displayName = (name && name.trim()) || emailPrefix || "用户";

  // Shared classes for top-level nav buttons. Mobile keeps the
  // compact h-8 / px-2.5 size; PC bumps to h-11 / px-4 + a slightly
  // larger font for visual weight.
  const navBtn =
    "h-9 px-2.5 text-sm sm:h-10 sm:px-3 sm:text-[0.95rem] lg:h-11 lg:px-5 lg:text-base font-medium rounded-lg transition-colors";

  return (
    <header className="bg-white/95 backdrop-blur border-b border-gray-200 sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-14 sm:h-16">
          <Brand href="/home" size="md" />

          <nav className="flex items-center gap-0.5 sm:gap-1">
            <NavLink
              href="/home"
              current={pathname === "/home"}
              className={navBtn}
            >
              首页
            </NavLink>
            <NavLink
              href="/zhibojian"
              current={pathname?.startsWith("/zhibojian") ?? false}
              className={navBtn}
            >
              消息流
            </NavLink>
            <NavLink
              href="/stock"
              current={pathname?.startsWith("/stock") ?? false}
              className={navBtn}
            >
              <span className="hidden sm:inline">个股体检</span>
              <span className="sm:hidden">体检</span>
            </NavLink>
            <NavLink
              href="/recap"
              current={pathname?.startsWith("/recap") ?? false}
              className={navBtn}
            >
              <span className="hidden sm:inline">盘后复盘</span>
              <span className="sm:hidden">复盘</span>
            </NavLink>
            <NavLink
              href="/themes"
              current={pathname?.startsWith("/themes") ?? false}
              className={navBtn}
            >
              <span className="hidden sm:inline">今日题材</span>
              <span className="sm:hidden">题材</span>
            </NavLink>
            <NavLink
              href="/channels"
              current={pathname === "/channels"}
              className={navBtn}
            >
              <span className="hidden sm:inline">策略信源</span>
              <span className="sm:hidden">信源</span>
            </NavLink>
            {isVip && (
              <NavLink
                href="/research"
                current={pathname === "/research"}
                className={navBtn}
              >
                智库
              </NavLink>
            )}

            {/* My Dropdown */}
            <div className="relative">
              <Button
                variant="ghost"
                onClick={() => setOpen(!open)}
                className={cn(navBtn, "flex items-center gap-1")}
                aria-expanded={open}
                aria-haspopup="true"
              >
                我的
                <ChevronDown
                  className={cn(
                    "w-3.5 h-3.5 lg:w-4 lg:h-4 transition-transform",
                    open && "rotate-180"
                  )}
                />
              </Button>

              {open && (
                <>
                  <div
                    className="fixed inset-0 z-10"
                    onClick={() => setOpen(false)}
                    aria-hidden="true"
                  />
                  <div
                    role="menu"
                    className="absolute right-0 top-full mt-2 w-60 bg-white rounded-xl shadow-lg border border-gray-100 py-2 z-20 animate-in fade-in slide-in-from-top-1 duration-150"
                  >
                    {/* User info */}
                    <div className="px-4 py-3 border-b border-gray-100">
                      <div className="flex items-center gap-2.5">
                        <div className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 ${
                          isVip ? "bg-emerald-50" : "bg-sky-50"
                        }`}>
                          {isVip ? (
                            <ShieldCheck className="w-4 h-4 text-emerald-700" />
                          ) : (
                            <User className="w-4 h-4 text-sky-700" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="text-sm font-medium text-gray-900 truncate">
                              {displayName}
                            </p>
                            {isVip && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 h-4 text-[9px] font-mono uppercase tracking-wider text-emerald-700 border border-emerald-600/50 bg-emerald-50 rounded-sm flex-shrink-0">
                                <ShieldCheck className="w-2.5 h-2.5" />
                                VIP
                              </span>
                            )}
                          </div>
                          {name && email && (
                            <p className="text-xs text-gray-400 truncate">
                              {email}
                            </p>
                          )}
                          <p className="text-xs text-gray-500 flex items-center gap-1 mt-0.5">
                            <Zap className="w-3 h-3 text-amber-500" />
                            <span className="tabular-nums">{points}</span> 积分
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Menu items */}
                    <div className="py-1">
                      <Link
                        href="/invite"
                        role="menuitem"
                        className="flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 hover:bg-sky-50 hover:text-sky-700 transition-colors"
                        onClick={() => setOpen(false)}
                      >
                        <Gift className="w-4 h-4 text-gray-400" />
                        邀请好友赚积分
                      </Link>
                      <Link
                        href="/points/history"
                        role="menuitem"
                        className="flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 hover:bg-amber-50 hover:text-amber-700 transition-colors"
                        onClick={() => setOpen(false)}
                      >
                        <ReceiptText className="w-4 h-4 text-gray-400" />
                        积分明细
                      </Link>
                      <button
                        role="menuitem"
                        onClick={() => signOut({ callbackUrl: "/login" })}
                        className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 hover:bg-red-50 hover:text-red-600 transition-colors"
                      >
                        <LogOut className="w-4 h-4 text-gray-400" />
                        退出登录
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </nav>
        </div>
      </div>
    </header>
  );
}

function NavLink({
  href,
  current,
  className,
  children,
}: {
  href: string;
  current: boolean;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={cn(
        "inline-flex items-center justify-center whitespace-nowrap select-none",
        "hover:bg-sky-50 hover:text-sky-700",
        current
          ? "text-sky-700 bg-sky-50/70"
          : "text-gray-700",
        className
      )}
    >
      {children}
    </Link>
  );
}
