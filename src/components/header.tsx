"use client";

import { signOut } from "next-auth/react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { LogOut, ChevronDown, User, Gift, Zap } from "lucide-react";

interface HeaderProps {
  points: number;
  email?: string;
}

export default function Header({ points, email }: HeaderProps) {
  const [open, setOpen] = useState(false);

  return (
    <header className="bg-white border-b border-gray-200 sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-16">
          <Link href="/dashboard" className="flex items-center gap-2">
            <div className="w-9 h-9 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-xl flex items-center justify-center">
              <img src="/icon-pulse.svg" alt="Logo" className="w-5 h-5" />
            </div>
            <span className="text-xl font-semibold text-gray-900">信息流动</span>
          </Link>
          <div className="flex items-center gap-1">
            <Link href="/dashboard">
              <Button variant="ghost" size="sm">首页</Button>
            </Link>
            <Link href="/zhibojian">
              <Button variant="ghost" size="sm">直播间</Button>
            </Link>
            <Link href="/channels">
              <Button variant="ghost" size="sm">频道</Button>
            </Link>

            {/* My Dropdown */}
            <div className="relative">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setOpen(!open)}
                className="flex items-center gap-1"
              >
                我的
                <ChevronDown className="w-3.5 h-3.5" />
              </Button>

              {open && (
                <>
                  <div
                    className="fixed inset-0 z-10"
                    onClick={() => setOpen(false)}
                  />
                  <div className="absolute right-0 top-full mt-1 w-56 bg-white rounded-xl shadow-lg border border-gray-100 py-2 z-20">
                    {/* User info */}
                    <div className="px-4 py-3 border-b border-gray-100">
                      <div className="flex items-center gap-2 mb-2">
                        <div className="w-8 h-8 bg-gray-100 rounded-full flex items-center justify-center">
                          <User className="w-4 h-4 text-gray-500" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-gray-900 truncate">
                            {email || "用户"}
                          </p>
                          <p className="text-xs text-gray-400 flex items-center gap-1">
                            <Zap className="w-3 h-3 text-green-500" />
                            {points} 积分
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Menu items */}
                    <div className="py-1">
                      <Link
                        href="/invite"
                        className="flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50"
                        onClick={() => setOpen(false)}
                      >
                        <Gift className="w-4 h-4 text-gray-400" />
                        邀请好友赚积分
                      </Link>
                      <button
                        onClick={() => signOut({ callbackUrl: "/login" })}
                        className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50"
                      >
                        <LogOut className="w-4 h-4 text-gray-400" />
                        退出登录
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
