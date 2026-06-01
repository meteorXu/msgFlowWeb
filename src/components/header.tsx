"use client";

import { signOut } from "next-auth/react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { LogOut } from "lucide-react";

interface HeaderProps {
  points: number;
}

export default function Header({ points }: HeaderProps) {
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
            <Link href="/zhijian">
              <Button variant="ghost" size="sm">直播间</Button>
            </Link>
            <Link href="/channels">
              <Button variant="ghost" size="sm">频道</Button>
            </Link>
            <Link href="/dashboard">
              <Button variant="ghost" size="sm">我的</Button>
            </Link>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => signOut({ callbackUrl: "/login" })}
              className="text-gray-500 hover:text-gray-700 ml-2"
            >
              <LogOut className="w-4 h-4 mr-1" />
              退出
            </Button>
          </div>
        </div>
      </div>
    </header>
  );
}