"use client";

import { signOut } from "next-auth/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { BookOpen, Check, ChevronDown, Gift, LayoutDashboard, Loader2, LogOut, Palette, ReceiptText, ShieldCheck, X, Zap } from "lucide-react";
import { Brand } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { AnimeAvatar } from "@/components/anime-avatar";
import { getUserAvatarSrc, getUserAvatarThumbSrc, USER_AVATAR_ASSETS } from "@/lib/avatar-assets";
import { cn } from "@/lib/utils";

interface HeaderProps {
  points: number;
  userId?: string;
  email?: string;
  name?: string | null;
  avatarPath?: string | null;
  isVip?: boolean;
  /** 匿名访问(公开路由)时为 true:隐藏用户下拉,显示登录/注册入口 */
  isAnonymous?: boolean;
}

export default function Header({
  points,
  userId,
  email,
  name,
  avatarPath,
  isVip = false,
  isAnonymous = false,
}: HeaderProps) {
  const [open, setOpen] = useState(false);
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  const [selectedAvatar, setSelectedAvatar] = useState<string | null>(avatarPath ?? null);
  const [savingAvatar, setSavingAvatar] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const pathname = usePathname();
  const router = useRouter();

  // Display name: 昵称 → 邮箱前缀 → "用户"
  const emailPrefix = email ? email.split("@")[0] : "";
  const displayName = (name && name.trim()) || emailPrefix || "用户";
  const avatarSeed = userId || email || emailPrefix || displayName;
  const avatarGenderSeed = name || emailPrefix || displayName;
  const avatarLookupKeys = [userId, email, name];
  const currentAvatarSrc = getUserAvatarSrc(avatarSeed, avatarGenderSeed, avatarLookupKeys, selectedAvatar);

  useEffect(() => {
    setSelectedAvatar(avatarPath ?? null);
  }, [avatarPath]);

  async function chooseAvatar(nextAvatar: string) {
    if (savingAvatar) return;
    setSavingAvatar(nextAvatar);
    setAvatarError(null);

    try {
      const response = await fetch("/api/user/avatar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ avatarPath: nextAvatar }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data?.error || "保存失败");
      }

      setSelectedAvatar(data.avatarPath || nextAvatar);
      setAvatarPickerOpen(false);
      router.refresh();
    } catch (error) {
      setAvatarError(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSavingAvatar(null);
    }
  }

  // Shared classes for top-level nav buttons. Mobile keeps the
  // compact h-8 / px-2.5 size; PC bumps to h-11 / px-4 + a slightly
  // larger font for visual weight.
  const navBtn =
    "h-9 px-2 text-[13px] sm:h-10 sm:px-3 sm:text-[0.95rem] lg:h-11 lg:px-5 lg:text-base font-medium rounded-lg transition-colors";

  return (
    <header className="bg-white/95 backdrop-blur border-b border-gray-200 sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-14 sm:h-16 gap-1.5 sm:gap-2">
          <div className="shrink-0">
            <Brand href="/home" size="md" />
          </div>

          <nav className="flex min-w-0 items-center gap-0.5 sm:gap-1">
            {/* 链接条:窄屏可横向收纳滚动(隐藏滚动条),保证整行永不撑破视口 */}
            <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto no-scrollbar sm:gap-1">
              <NavLink
                href="/home"
                current={pathname === "/home"}
                className={navBtn}
              >
                首页
              </NavLink>
              {/* 7×24:纯新闻推送流,独立于 KOL 直播间 */}
              <NavLink
                href="/news"
                current={pathname?.startsWith("/news") ?? false}
                className={navBtn}
              >
                7×24
              </NavLink>
              <NavLink
                href="/zhibojian"
                current={pathname?.startsWith("/zhibojian") ?? false}
                className={navBtn}
              >
                直播间
              </NavLink>
              {/*
                消息流
              </NavLink>
              */}
              {/*
                「AI 工具」这一组入口先从顶部导航隐藏 ——
                顶部现在留给「直播 / 盘前计划 / 盘中交易 / 盘后复盘」这几条主线。
                页面本身没动，URL 直接访问照样能用。
                <NavLink
                  href="/ai"
                  current={["/ai", "/stock", "/themes", "/sentiment", "/digest", "/ask"].some(
                    (p) => pathname?.startsWith(p) ?? false,
                  )}
                  className={navBtn}
                >
                  AI 工具
                </NavLink>
              */}
              <NavLink
                href="/channels"
                current={pathname === "/channels"}
                className={navBtn}
              >
                <span className="hidden sm:inline">策略信源</span>
                <span className="sm:hidden">信源</span>
              </NavLink>
              {/* 盘前计划:收盘后各频道发出来的次日计划,原文按频道呈现 */}
              <NavLink
                href="/brief/today"
                current={pathname?.startsWith("/brief") ?? false}
                className={navBtn}
              >
                盘前计划
              </NavLink>
              {/* 盘中交易:各频道当天实际发生的买卖,与「盘后复盘」对标 */}
              <NavLink
                href="/intraday"
                current={pathname?.startsWith("/intraday") ?? false}
                className={navBtn}
              >
                盘中交易
              </NavLink>
              {/* 盘后复盘:与「智库」同级的顶层入口,数据来自公开行情口径,登录即可查看 */}
              <NavLink
                href="/recap"
                current={pathname?.startsWith("/recap") ?? false}
                className={navBtn}
              >
                盘后复盘
              </NavLink>
            </div>

            {/* 匿名态:只给登录/注册入口,不下发任何用户数据 */}
            <ThemeToggle />

            {isAnonymous && (
              <div className="flex shrink-0 items-center gap-2">
                <Link
                  href="/login"
                  className="rounded-full border border-slate-200 bg-white/80 px-3 py-1.5 text-sm text-slate-700 transition-colors hover:border-sky-300 hover:text-sky-700"
                >
                  登录
                </Link>
                <Link
                  href="/register"
                  className="rounded-full bg-slate-950 px-3 py-1.5 text-sm text-white transition-colors hover:bg-slate-800"
                >
                  注册
                </Link>
              </div>
            )}

            {/* My Dropdown:固定在右侧、移出滚动条,菜单不会被裁切 */}
            <div className={cn("relative shrink-0", isAnonymous && "hidden")}>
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
                    className="absolute right-0 top-full mt-2 w-60 max-w-[calc(100vw-2rem)] bg-white rounded-xl shadow-lg border border-gray-100 py-2 z-20 animate-in fade-in slide-in-from-top-1 duration-150"
                  >
                    {/* User info */}
                    <div className="px-4 py-3 border-b border-gray-100">
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          className="group relative shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:ring-offset-2"
                          onClick={() => setAvatarPickerOpen(true)}
                          aria-label="更换头像"
                        >
                          <AnimeAvatar
                            seed={avatarSeed}
                            genderSeed={avatarGenderSeed}
                            lookupKeys={avatarLookupKeys}
                            avatarPath={selectedAvatar}
                            vip={isVip}
                            size="sm"
                          />
                          <span className="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full border border-white bg-slate-950 text-cyan-200 shadow-sm transition-transform group-hover:scale-110">
                            <Palette className="h-2.5 w-2.5" />
                          </span>
                        </button>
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
                        href="/workspace"
                        role="menuitem"
                        className="flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 hover:bg-sky-50 hover:text-sky-700 transition-colors"
                        onClick={() => setOpen(false)}
                      >
                        <LayoutDashboard className="w-4 h-4 text-gray-400" />
                        我的工作台
                      </Link>
                      {isVip && (
                        <Link
                          href="/research"
                          role="menuitem"
                          className="flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 hover:bg-sky-50 hover:text-sky-700 transition-colors"
                          onClick={() => setOpen(false)}
                        >
                          <BookOpen className="w-4 h-4 text-gray-400" />
                          智库
                        </Link>
                      )}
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

      {avatarPickerOpen && (
        <div className="fixed left-0 top-0 z-[999] h-dvh w-screen overflow-y-auto overscroll-contain px-3 py-3 sm:px-6 sm:py-8">
          <button
            type="button"
            className="fixed inset-0 bg-slate-950/66 backdrop-blur-sm"
            onClick={() => setAvatarPickerOpen(false)}
            aria-label="关闭头像选择"
          />
          <div className="relative grid min-h-full place-items-center">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="选择头像"
            className="relative flex h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-white/15 bg-slate-950 text-white shadow-2xl sm:h-auto sm:max-h-[min(760px,calc(100dvh-4rem))]"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <AnimeAvatar
                  seed={avatarSeed}
                  genderSeed={avatarGenderSeed}
                  lookupKeys={avatarLookupKeys}
                  avatarPath={selectedAvatar}
                  vip={isVip}
                  size="md"
                />
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold">选择头像</h2>
                  <p className="truncate text-xs text-slate-400">{displayName}</p>
                </div>
              </div>
              <button
                type="button"
                className="grid h-8 w-8 place-items-center rounded-md text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                onClick={() => setAvatarPickerOpen(false)}
                aria-label="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
              <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-6 sm:gap-3 md:grid-cols-8">
                {USER_AVATAR_ASSETS.map((asset) => {
                  const active = currentAvatarSrc === asset;
                  const saving = savingAvatar === asset;
                  return (
                    <button
                      key={asset}
                      type="button"
                      className={cn(
                        "group relative aspect-square overflow-hidden rounded-lg bg-slate-900 ring-1 ring-white/10 transition-all hover:-translate-y-0.5 hover:ring-cyan-300/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300",
                        active && "ring-2 ring-cyan-300 shadow-[0_0_24px_rgba(34,211,238,0.35)]",
                      )}
                      onClick={() => chooseAvatar(asset)}
                      aria-label="选择该头像"
                    >
                      <img
                        src={getUserAvatarThumbSrc(asset)}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                        className="h-full w-full object-cover object-center transition-transform duration-200 group-hover:scale-105"
                      />
                      <span className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_28%_18%,rgba(255,255,255,0.36),transparent_24%)] mix-blend-screen" />
                      {(active || saving) && (
                        <span className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-cyan-300 text-slate-950 shadow-lg">
                          {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {avatarError && (
                <p className="mt-3 rounded-md border border-red-400/30 bg-red-500/10 px-3 py-2 text-sm text-red-100">
                  {avatarError}
                </p>
              )}
            </div>
          </div>
          </div>
        </div>
      )}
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
