"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, ChevronUp, FileText, Power, ShieldCheck } from "lucide-react";

interface Subscription {
  id: string;
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  subscribedAt: string;
}

interface User {
  id: string;
  email: string;
  name: string | null;
  points: number;
  inviteCode: string;
  createdAt: string;
  isActive: boolean;
  isVip: boolean;
  subscriptions: { id: string; channelId: string }[];
  invitedCount: number;
  subscriptionDetails?: Subscription[];
}

export default function AdminUsersPage() {
  const router = useRouter();
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedUser, setExpandedUser] = useState<string | null>(null);
  const [unsubcribing, setUnsubcribing] = useState<string | null>(null);

  useEffect(() => {
    fetchUsers();
  }, []);

  async function fetchUsers() {
    try {
      const res = await fetch("/api/admin/users");
      if (res.ok) {
        const data = await res.json();
        setUsers(data);
      }
    } catch (error) {
      console.error("获取用户失败:", error);
    } finally {
      setLoading(false);
    }
  }

  async function toggleExpandUser(userId: string) {
    if (expandedUser === userId) {
      setExpandedUser(null);
      return;
    }
    setExpandedUser(userId);

    const user = users.find((u) => u.id === userId);
    if (user && !user.subscriptionDetails) {
      try {
        const res = await fetch(`/api/admin/users/${userId}/subscriptions`);
        if (res.ok) {
          const data = await res.json();
          setUsers((prev) =>
            prev.map((u) =>
              u.id === userId ? { ...u, subscriptionDetails: data } : u
            )
          );
        }
      } catch (error) {
        console.error("获取订阅详情失败:", error);
      }
    }
  }

  async function handleUnsubscribe(subscriptionId: string, userId: string) {
    if (!confirm("确定要取消订阅吗？")) return;

    setUnsubcribing(subscriptionId);
    try {
      const res = await fetch(`/api/admin/channels/unsubscribe`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscriptionId }),
      });

      if (res.ok) {
        toast.success("已取消订阅");
        setUsers((prev) =>
          prev.map((u) => {
            if (u.id === userId) {
              const newSubs = u.subscriptionDetails?.filter(
                (s) => s.id !== subscriptionId
              );
              const newSubsCount = u.subscriptions.filter(
                (s) => s.id !== subscriptionId
              );
              return {
                ...u,
                subscriptions: newSubsCount,
                subscriptionDetails: newSubs,
              };
            }
            return u;
          })
        );
      } else {
        toast.error("取消订阅失败");
      }
    } catch {
      toast.error("发生错误");
    } finally {
      setUnsubcribing(null);
    }
  }

  async function handleToggleActive(user: User) {
    const next = !user.isActive;
    const confirmMsg = next
      ? "确定要启用该用户？"
      : "确定要停用该用户？停用后该用户将在 1 分钟内被强制下线。";
    if (!confirm(confirmMsg)) return;

    try {
      const res = await fetch(`/api/admin/users/${user.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: next }),
      });
      if (res.ok) {
        toast.success(next ? "已启用" : "已停用");
        setUsers((prev) =>
          prev.map((u) => (u.id === user.id ? { ...u, isActive: next } : u))
        );
      } else {
        toast.error("操作失败");
      }
    } catch {
      toast.error("发生错误");
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-ink" />
      </div>
    );
  }

  return (
    <div className="w-full bg-paper text-ink">
      {/* Page header */}
      <header className="border-b-2 border-ink pb-4 mb-6">
        <div className="flex items-baseline gap-2 mb-2">
          <span className="font-display italic text-ft-red text-lg font-black leading-none">§</span>
          <h1 className="font-serif-cn text-3xl md:text-4xl font-black tracking-tight leading-none">
            用户管理
          </h1>
        </div>
        <p className="font-serif-cn text-sm text-ink-mute mt-2">
          共 {users.length} 位用户 · {users.reduce((sum, u) => sum + u.subscriptions.length, 0)} 订阅总数
        </p>
      </header>

      {users.length === 0 ? (
        <div className="border border-ink py-16 text-center">
          <p className="font-display italic text-3xl text-ink-mute mb-2">No Users</p>
          <p className="font-serif-cn text-sm text-ink-mute">还没有用户注册</p>
        </div>
      ) : (
        <div className="border-t border-ink">
          {users.map((user, idx) => {
            const num = String(idx + 1).padStart(2, "0");
            return (
              <article key={user.id} className={`border-b border-ink/15 transition-colors ${user.isActive ? "hover:bg-paper-tint" : "bg-ink/[0.04]"}`}>
                <div className="py-3 px-1 sm:py-4">
                  {/* Row 1: number + username + actions (always visible) */}
                  <div className="flex items-start gap-3">
                    <span className="font-display italic text-xl sm:text-2xl text-ink leading-none flex-shrink-0 w-6 sm:w-auto">
                      {num}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-serif-cn text-base font-medium text-ink truncate min-w-0">
                          {user.name ? `@${user.name}` : `用户 ${user.id.slice(-6)}`}
                        </p>
                        {!user.isActive && (
                          <span className="font-mono text-[10px] uppercase tracking-widest text-ft-red border border-ft-red/40 px-1.5 py-0.5 flex-shrink-0">
                            Disabled
                          </span>
                        )}
                        {user.isVip && user.isActive && (
                          <span className="font-mono text-[10px] uppercase tracking-widest text-emerald-700 border border-emerald-600/50 bg-emerald-50 px-1.5 py-0.5 flex-shrink-0 inline-flex items-center gap-1">
                            <ShieldCheck className="w-2.5 h-2.5" />
                            智库权限
                          </span>
                        )}
                      </div>
                      <p className="font-mono text-[11px] text-ink-mute mt-0.5 break-all">
                        {user.email} · {new Date(user.createdAt).toLocaleDateString("zh-CN")}
                      </p>
                    </div>
                    {/* Mobile-only: actions on the right of row 1 */}
                    <div className="flex gap-1 flex-shrink-0 sm:hidden">
                      <button
                        onClick={() => handleToggleActive(user)}
                        className={`h-9 w-9 flex items-center justify-center border transition-colors ${
                          user.isActive
                            ? "border-ink/30 text-ink-mute hover:border-ft-red hover:text-ft-red"
                            : "border-ft-red/40 bg-ft-red/10 text-ft-red hover:bg-ft-red hover:text-paper hover:border-ft-red"
                        }`}
                        title={user.isActive ? "停用该用户" : "启用该用户"}
                      >
                        <Power className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => router.push(`/admin/users/${user.id}`)}
                        className="h-9 w-9 flex items-center justify-center border border-ink/30 hover:border-ink hover:bg-ink hover:text-paper"
                        title="查看详情"
                      >
                        <FileText className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Row 2: stats (points / subs / invites) — desktop: inline, mobile: 3-col strip */}
                  <div className="mt-2.5 grid grid-cols-3 gap-2 sm:flex sm:items-center sm:gap-6 sm:mt-2 pl-9 sm:pl-0">
                    <div>
                      <p className="font-mono text-base sm:text-lg font-bold text-ink tabular-nums">
                        {user.points.toLocaleString()}
                        <span className="text-ink-mute text-[10px] ml-1 font-normal uppercase tracking-wider">pts</span>
                      </p>
                    </div>
                    <div>
                      <button
                        onClick={() => toggleExpandUser(user.id)}
                        className="inline-flex items-center gap-1 font-mono text-sm text-ink-soft hover:text-ink"
                      >
                        {user.subscriptions.length}
                        <span className="text-ink-mute text-[10px] uppercase tracking-wider">subs</span>
                        {expandedUser === user.id ? (
                          <ChevronUp className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>
                    </div>
                    <div className="font-mono text-xs text-ink-mute sm:ml-auto">
                      <span className="text-ink-soft">{user.invitedCount}</span>
                      <span className="ml-1 text-ink-pale">invites</span>
                    </div>
                  </div>

                  {/* Desktop actions — hidden on mobile (rendered in row 1) */}
                  <div className="hidden sm:flex gap-1 mt-3 pl-9">
                    <button
                      onClick={() => handleToggleActive(user)}
                      className={`h-8 px-2.5 inline-flex items-center gap-1.5 border font-mono text-[10px] uppercase tracking-widest transition-colors ${
                        user.isActive
                          ? "border-ink/30 text-ink-mute hover:border-ft-red hover:text-ft-red"
                          : "border-ft-red/40 bg-ft-red/10 text-ft-red hover:bg-ft-red hover:text-paper hover:border-ft-red"
                      }`}
                    >
                      <Power className="w-3.5 h-3.5" />
                      {user.isActive ? "停用" : "启用"}
                    </button>
                    <button
                      onClick={() => router.push(`/admin/users/${user.id}`)}
                      className="h-8 px-2.5 inline-flex items-center gap-1.5 border border-ink/30 hover:border-ink hover:bg-ink hover:text-paper font-mono text-[10px] uppercase tracking-widest"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      详情
                    </button>
                  </div>
                </div>
                {expandedUser === user.id && user.subscriptionDetails && (
                  <div className="border-t border-ink/10 bg-paper-tint px-4 py-3">
                    {user.subscriptionDetails.length === 0 ? (
                      <p className="font-serif-cn text-xs text-ink-mute">暂无订阅</p>
                    ) : (
                      <div className="space-y-1.5">
                        {user.subscriptionDetails.map((sub) => (
                          <div
                            key={sub.id}
                            className="flex items-center justify-between py-1"
                          >
                            <span className="font-serif-cn text-sm text-ink">
                              {sub.channelIcon || "📢"} {sub.channelName}
                            </span>
                            <button
                              onClick={() => handleUnsubscribe(sub.id, user.id)}
                              disabled={unsubcribing === sub.id}
                              className="font-mono text-[10px] uppercase tracking-widest text-ft-red hover:underline"
                            >
                              {unsubcribing === sub.id ? "..." : "Unsubscribe"}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <footer className="mt-12 pt-4 border-t border-ink flex items-baseline justify-between">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
          © 编辑部 · Users
        </p>
        <p className="font-display italic text-xs text-ink-mute">
          Every user counts.
        </p>
      </footer>
    </div>
  );
}
