"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { ArrowLeft, Save, Power, ShieldCheck, ShieldOff, Loader2, ReceiptText, UserRoundPlus, X } from "lucide-react";
import { RESEARCH_VIP_ANNUAL_COST } from "@/lib/subscription-display";

interface ChannelStatus {
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  subscribed: boolean;
}

interface UserDetail {
  id: string;
  email: string;
  name: string | null;
  points: number;
  inviteCode: string;
  createdAt: string;
  isActive: boolean;
  isVip: boolean;
  vipExpiresAt: string | null;
  vipGrantedAt: string | null;
  invitedCount: number;
  subscribedCount: number;
  channels: ChannelStatus[];
}

interface InviteDetail {
  id: string;
  email: string;
  name: string | null;
  points: number;
  inviteCode: string;
  createdAt: string;
  isActive: boolean;
  isVip: boolean;
  inviteRewardClaimed: boolean;
  inviteRewardClaimedAt: string | null;
}

interface SubscriptionDetail {
  id: string;
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  channelMonthlyCost: number;
  channelCategory: string | null;
  channelListed: boolean;
  channelActive: boolean;
  subscribedAt: string;
  expiresAt: string | null;
  membershipLabel: string;
  billingCycle: "monthly" | "annual" | "lifetime";
  refundAmount: number;
  remainingDays: number;
}

export default function AdminUserDetailPage() {
  const params = useParams();
  const router = useRouter();
  const userId = params.userId as string;

  const [user, setUser] = useState<UserDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [vipToggling, setVipToggling] = useState(false);
  const [invitesOpen, setInvitesOpen] = useState(false);
  const [subscriptionsOpen, setSubscriptionsOpen] = useState(false);
  const [invites, setInvites] = useState<InviteDetail[]>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionDetail[]>([]);
  const [invitesLoading, setInvitesLoading] = useState(false);
  const [subscriptionsLoading, setSubscriptionsLoading] = useState(false);
  const [cancelingSubscriptionId, setCancelingSubscriptionId] = useState<string | null>(null);

  useEffect(() => {
    fetchUserDetail();
  }, [userId]);

  async function fetchUserDetail() {
    try {
      const res = await fetch(`/api/admin/users/${userId}`);
      if (res.ok) {
        const data = await res.json();
        setUser(data);
      } else if (res.status === 404) {
        toast.error("用户不存在");
        router.back();
      }
    } catch (error) {
      console.error("获取用户详情失败:", error);
    } finally {
      setLoading(false);
    }
  }

  async function handleToggleChannel(channelId: string) {
    if (!user) return;
    setToggling(true);

    const updatedChannels = user.channels.map((ch) =>
      ch.channelId === channelId ? { ...ch, subscribed: !ch.subscribed } : ch
    );
    setUser({ ...user, channels: updatedChannels });

    try {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelToggles: [{ channelId, subscribed: !user.channels.find((c) => c.channelId === channelId)?.subscribed }],
        }),
      });
      if (!res.ok) {
        setUser(user);
        toast.error("更新失败");
      }
    } catch {
      setUser(user);
      toast.error("发生错误");
    } finally {
      setToggling(false);
    }
  }

  async function loadInvites() {
    setInvitesLoading(true);
    try {
      const res = await fetch(`/api/admin/users/${userId}/invites`);
      if (!res.ok) {
        toast.error("邀请详情加载失败");
        return;
      }
      setInvites(await res.json());
    } catch (error) {
      console.error("获取邀请详情失败:", error);
      toast.error("邀请详情加载失败");
    } finally {
      setInvitesLoading(false);
    }
  }

  async function loadSubscriptions() {
    setSubscriptionsLoading(true);
    try {
      const res = await fetch(`/api/admin/users/${userId}/subscriptions`);
      if (!res.ok) {
        toast.error("订阅详情加载失败");
        return;
      }
      setSubscriptions(await res.json());
    } catch (error) {
      console.error("获取订阅详情失败:", error);
      toast.error("订阅详情加载失败");
    } finally {
      setSubscriptionsLoading(false);
    }
  }

  async function handleToggleInvitesPanel() {
    const next = !invitesOpen;
    setInvitesOpen(next);
    if (next && invites.length === 0 && user?.invitedCount) {
      await loadInvites();
    }
  }

  async function handleToggleSubscriptionsPanel() {
    const next = !subscriptionsOpen;
    setSubscriptionsOpen(next);
    if (next && subscriptions.length === 0 && user?.subscribedCount) {
      await loadSubscriptions();
    }
  }

  async function handleCancelSubscription(subscription: SubscriptionDetail) {
    const refundText = subscription.refundAmount > 0
      ? `预计返还 ${subscription.refundAmount} 积分，剩余 ${subscription.remainingDays} 天。`
      : "该订阅无可返还积分。";
    if (!confirm(`确定取消 ${subscription.channelName} 的订阅？${refundText}`)) return;

    setCancelingSubscriptionId(subscription.id);
    try {
      const res = await fetch("/api/admin/channels/unsubscribe", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscriptionId: subscription.id }),
      });
      if (!res.ok) {
        const message = await res.text();
        toast.error(message || "取消订阅失败");
        return;
      }
      const result = await res.json();
      setSubscriptions((items) => items.filter((item) => item.id !== subscription.id));
      await fetchUserDetail();
      toast.success(
        result.refundAmount > 0
          ? `已取消订阅并返还 ${result.refundAmount} 积分`
          : "已取消订阅",
      );
    } catch (error) {
      console.error("后台取消订阅失败:", error);
      toast.error("取消订阅失败");
    } finally {
      setCancelingSubscriptionId(null);
    }
  }

  async function handleSave() {
    if (!user) return;
    if (!Number.isInteger(user.points) || user.points < 0) {
      toast.error("请输入有效的积分数量");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ points: user.points }),
      });
      if (res.ok) {
        toast.success("用户资料已保存");
        router.back();
      } else {
        toast.error("保存失败");
      }
    } catch {
      toast.error("发生错误");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive() {
    if (!user) return;
    const next = !user.isActive;
    const confirmMsg = next
      ? "确定要启用该用户？"
      : "确定要停用该用户？停用后该用户将在 1 分钟内被强制下线。";
    if (!confirm(confirmMsg)) return;

    try {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: next }),
      });
      if (res.ok) {
        setUser({ ...user, isActive: next });
        toast.success(next ? "已启用" : "已停用");
      } else {
        toast.error("操作失败");
      }
    } catch {
      toast.error("发生错误");
    }
  }

  async function handleToggleVip() {
    if (!user) return;
    const next = !user.isVip;
    const confirmMsg = next
      ? `确定要开通该用户的智库权限？将扣除 ${RESEARCH_VIP_ANNUAL_COST.toLocaleString()} 积分，有效期 1 年。`
      : "确定要取消该用户的智库权限？取消后 1 分钟内 /research 会被拦截。";
    if (!confirm(confirmMsg)) return;

    setVipToggling(true);
    try {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isVip: next }),
      });
      if (res.ok) {
        const vipExpiresAt = next ? new Date() : null;
        vipExpiresAt?.setFullYear(vipExpiresAt.getFullYear() + 1);
        setUser({
          ...user,
          points: next ? user.points - RESEARCH_VIP_ANNUAL_COST : user.points,
          isVip: next,
          vipGrantedAt: next && !user.vipGrantedAt ? new Date().toISOString() : user.vipGrantedAt,
          vipExpiresAt: next ? vipExpiresAt?.toISOString() ?? null : user.vipExpiresAt,
        });
        toast.success(next ? "已开通智库权限" : "已取消智库权限");
      } else {
        const message = await res.text();
        toast.error(message || "操作失败");
      }
    } catch {
      toast.error("发生错误");
    } finally {
      setVipToggling(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-ink" />
      </div>
    );
  }

  if (!user) return null;

  const subscribedCount = user.subscribedCount ?? user.channels.filter((c) => c.subscribed).length;
  const displayName = user.name ? `@${user.name}` : `用户 ${user.id.slice(-6)}`;

  return (
    <div className="w-full bg-paper text-ink">
      <header className="border-b-2 border-ink pb-4 mb-6">
        <button
          onClick={() => router.back()}
          className="inline-flex items-center gap-1 h-9 px-2 -ml-2 font-mono text-[10px] uppercase tracking-widest text-ink-mute hover:text-ink mb-3"
        >
          <ArrowLeft className="w-3 h-3" />
          Back
        </button>
        <h1 className="font-serif-cn text-3xl md:text-4xl font-black tracking-tight leading-none">
          用户档案
        </h1>
        <p className="font-serif-cn text-sm text-ink-mute mt-2 break-all">
          {displayName} · {user.email}
        </p>
      </header>

      {/* Stats dateline */}
      <section className="mb-10 grid grid-cols-2 lg:grid-cols-6 border-y border-ink divide-y lg:divide-y-0 lg:divide-x divide-ink">
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0 col-span-2 lg:col-span-1">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">Email</p>
          <p className="font-mono text-xs text-ink break-all">{user.email}</p>
        </div>
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">Points</p>
          <Input
            type="number"
            inputMode="numeric"
            min="0"
            value={user.points}
            onChange={(e) => {
              const next = Number.parseInt(e.target.value, 10);
              setUser({ ...user, points: Number.isNaN(next) ? 0 : next });
            }}
            className="h-12 rounded-none border-ink font-display text-3xl md:text-4xl font-black tabular-nums"
            aria-label="编辑积分"
          />
        </div>
        <button
          type="button"
          onClick={subscribedCount > 0 ? handleToggleSubscriptionsPanel : undefined}
          disabled={subscribedCount === 0}
          className={`py-5 md:px-6 first:md:pl-0 last:md:pr-0 text-left transition-colors ${
            subscribedCount > 0 ? "hover:bg-paper-tint cursor-pointer" : "cursor-default"
          }`}
          aria-expanded={subscriptionsOpen}
        >
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">Subscribed</p>
          <p className="font-display text-4xl md:text-5xl font-black leading-none">
            {subscribedCount}
            <span className="font-serif-cn text-lg font-normal text-ink-mute ml-1">/ {user.channels.length}</span>
          </p>
          {subscribedCount > 0 && (
            <span className="mt-2 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest text-ft-red">
              <ReceiptText className="w-3 h-3" />
              {subscriptionsOpen ? "Hide details" : "View details"}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={user.invitedCount > 0 ? handleToggleInvitesPanel : undefined}
          disabled={user.invitedCount === 0}
          className={`py-5 md:px-6 first:md:pl-0 last:md:pr-0 text-left transition-colors ${
            user.invitedCount > 0 ? "hover:bg-paper-tint cursor-pointer" : "cursor-default"
          }`}
          aria-expanded={invitesOpen}
        >
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">Invites</p>
          <p className="font-display text-4xl md:text-5xl font-black leading-none">{user.invitedCount}</p>
          {user.invitedCount > 0 && (
            <span className="mt-2 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest text-ft-red">
              <UserRoundPlus className="w-3 h-3" />
              {invitesOpen ? "Hide details" : "View details"}
            </span>
          )}
        </button>
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">Joined</p>
          <p className="font-mono text-base text-ink mt-1">
            {new Date(user.createdAt).toLocaleDateString("zh-CN")}
          </p>
          <p className="font-mono text-xs text-ink-mute mt-1">{user.inviteCode}</p>
        </div>
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2 flex items-center gap-1">
            <ShieldCheck className="w-3 h-3" />
            智库权限
          </p>
          <p
            className={`font-display text-2xl md:text-3xl font-black leading-none ${
              user.isVip ? "text-emerald-700" : "text-ink-mute"
            }`}
          >
            {user.isVip ? "已开通" : "未开通"}
          </p>
          {user.isVip && user.vipGrantedAt && (
            <p className="font-mono text-[10px] text-ink-mute mt-1">
              {new Date(user.vipGrantedAt).toLocaleDateString("zh-CN")} 起
              {user.vipExpiresAt ? ` · 至 ${new Date(user.vipExpiresAt).toLocaleDateString("zh-CN")}` : " · 永久"}
            </p>
          )}
        </div>
      </section>

      {(subscriptionsOpen || invitesOpen) && (
        <section className="mb-10 grid gap-6 lg:grid-cols-2">
          {subscriptionsOpen && (
            <div className="border-y-2 border-ink py-4">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-serif-cn text-2xl font-black">订阅详情</h2>
                  <p className="mt-1 text-sm text-ink-mute">后台取消订阅会按剩余有效期自动返还积分，并写入积分流水。</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSubscriptionsOpen(false)}
                  className="h-8 w-8 inline-flex items-center justify-center border border-ink/30 hover:border-ink"
                  aria-label="关闭订阅详情"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {subscriptionsLoading ? (
                <div className="flex items-center gap-2 py-8 font-mono text-xs uppercase tracking-widest text-ink-mute">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading subscriptions
                </div>
              ) : subscriptions.length === 0 ? (
                <p className="py-8 text-sm text-ink-mute">暂无订阅记录。</p>
              ) : (
                <div className="space-y-3">
                  {subscriptions.map((sub) => (
                    <div key={sub.id} className="border border-ink/20 bg-paper-tint p-4">
                      <div className="flex items-start gap-3">
                        <span className="text-xl leading-none">{sub.channelIcon || "📢"}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-serif-cn text-lg font-bold text-ink">{sub.channelName}</p>
                            <span className="border border-ink/20 px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                              {sub.membershipLabel}
                            </span>
                            {!sub.channelListed && (
                              <span className="border border-amber-700/30 bg-amber-50 px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-amber-800">
                                Unlisted
                              </span>
                            )}
                          </div>
                          <p className="mt-2 font-mono text-xs text-ink-mute">
                            订阅 {new Date(sub.subscribedAt).toLocaleString("zh-CN")}
                            {sub.expiresAt ? ` · 到期 ${new Date(sub.expiresAt).toLocaleString("zh-CN")}` : " · 长期有效"}
                          </p>
                          <p className="mt-2 font-mono text-xs text-ink">
                            月费 {sub.channelMonthlyCost} · 预计返还{" "}
                            <span className="font-bold text-ft-red">{sub.refundAmount}</span> 积分
                            {sub.remainingDays > 0 ? ` · 剩余 ${sub.remainingDays} 天` : ""}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => handleCancelSubscription(sub)}
                          disabled={cancelingSubscriptionId === sub.id}
                          className="h-9 shrink-0 rounded-none border-ft-red px-3 font-mono text-[10px] uppercase tracking-widest text-ft-red hover:bg-ft-red hover:text-paper"
                        >
                          {cancelingSubscriptionId === sub.id ? "..." : "取消并退款"}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {invitesOpen && (
            <div className="border-y-2 border-ink py-4">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-serif-cn text-2xl font-black">邀请详情</h2>
                  <p className="mt-1 text-sm text-ink-mute">展示通过该用户邀请码注册的账号及邀请奖励状态。</p>
                </div>
                <button
                  type="button"
                  onClick={() => setInvitesOpen(false)}
                  className="h-8 w-8 inline-flex items-center justify-center border border-ink/30 hover:border-ink"
                  aria-label="关闭邀请详情"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {invitesLoading ? (
                <div className="flex items-center gap-2 py-8 font-mono text-xs uppercase tracking-widest text-ink-mute">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading invites
                </div>
              ) : invites.length === 0 ? (
                <p className="py-8 text-sm text-ink-mute">暂无邀请记录。</p>
              ) : (
                <div className="divide-y divide-ink/15 border-t border-ink/20">
                  {invites.map((invite) => (
                    <div key={invite.id} className="py-4">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <p className="font-serif-cn text-lg font-bold text-ink">
                          {invite.name ? `@${invite.name}` : `用户 ${invite.id.slice(-6)}`}
                        </p>
                        <span className="font-mono text-xs text-ink-mute break-all">{invite.email}</span>
                        <span className={`border px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest ${
                          invite.isActive
                            ? "border-emerald-700/30 text-emerald-700"
                            : "border-ft-red/30 text-ft-red"
                        }`}>
                          {invite.isActive ? "Active" : "Disabled"}
                        </span>
                        {invite.isVip && (
                          <span className="border border-emerald-700/30 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-emerald-700">
                            Research VIP
                          </span>
                        )}
                      </div>
                      <p className="mt-2 font-mono text-xs text-ink-mute">
                        注册 {new Date(invite.createdAt).toLocaleString("zh-CN")} · 积分 {invite.points} · 邀请码 {invite.inviteCode}
                      </p>
                      <p className="mt-1 font-mono text-xs text-ink">
                        奖励状态: {invite.inviteRewardClaimed ? "已结算" : "未结算"}
                        {invite.inviteRewardClaimedAt
                          ? ` · ${new Date(invite.inviteRewardClaimedAt).toLocaleString("zh-CN")}`
                          : ""}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Channel permissions */}
      <div className="flex items-baseline justify-between mb-4">
        <div>
          <h2 className="font-serif-cn text-2xl md:text-3xl font-bold">
            频道权限 · Channel Access
          </h2>
          <p className="mt-1 text-sm text-ink-mute">
            用于后台直接授予或移除该用户对已上架频道的订阅权限；开启后无需用户自行扣积分订阅即可访问该频道。
          </p>
        </div>
      </div>

      <div className="border-t border-ink">
        {user.channels.map((ch, idx) => {
          const num = String(idx + 1).padStart(2, "0");
          return (
            <div
              key={ch.channelId}
              className="flex items-center gap-3 py-3 border-b border-ink/15 hover:bg-paper-tint transition-colors"
            >
              <span className="font-display italic text-base sm:text-xl text-ink-mute leading-none flex-shrink-0 w-6 sm:w-8">
                {num}
              </span>
              <span className="text-lg flex-shrink-0">{ch.channelIcon || "📢"}</span>
              <span className="flex-1 min-w-0 font-serif-cn text-base text-ink truncate">
                {ch.channelName}
              </span>
              <button
                onClick={() => handleToggleChannel(ch.channelId)}
                disabled={toggling}
                aria-label={ch.subscribed ? "取消订阅" : "订阅"}
                className={`relative h-7 w-12 sm:h-7 sm:w-12 flex-shrink-0 transition-colors ${
                  ch.subscribed ? "bg-ink" : "bg-ink/15"
                }`}
              >
                <span
                  className={`absolute top-1/2 -translate-y-1/2 w-5 h-5 bg-paper transition-all ${
                    ch.subscribed ? "left-6" : "left-1"
                  }`}
                />
              </button>
            </div>
          );
        })}
      </div>

      <div className="mt-8 pt-4 border-t border-ink flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3">
        <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 w-full sm:w-auto">
          <Button
            onClick={handleToggleActive}
            variant="outline"
            className={`h-11 sm:h-9 px-4 font-mono text-xs uppercase tracking-widest rounded-none w-full sm:w-auto ${
              user.isActive
                ? "border-ink/30 text-ink-soft hover:border-ft-red hover:text-ft-red"
                : "border-ft-red bg-ft-red text-paper hover:bg-ft-red/90 hover:border-ft-red"
            }`}
          >
            <Power className="w-3.5 h-3.5 mr-1.5" strokeWidth={2.5} />
            {user.isActive ? "停用该用户" : "启用该用户"}
          </Button>
          <Button
            onClick={handleToggleVip}
            disabled={vipToggling}
            variant="outline"
            className={`h-11 sm:h-9 px-4 font-mono text-xs uppercase tracking-widest rounded-none w-full sm:w-auto ${
              user.isVip
                ? "border-emerald-600 bg-emerald-50 text-emerald-700 hover:bg-emerald-600 hover:text-paper hover:border-emerald-600"
                : "border-ink/30 text-ink-soft hover:border-emerald-600 hover:text-emerald-700"
            }`}
          >
            {user.isVip ? (
              <ShieldOff className="w-3.5 h-3.5 mr-1.5" strokeWidth={2.5} />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 mr-1.5" strokeWidth={2.5} />
            )}
            {vipToggling ? "..." : user.isVip ? "取消智库权限" : "开通智库权限"}
          </Button>
        </div>
        <Button
          onClick={handleSave}
          disabled={saving}
          className="h-11 sm:h-9 px-4 font-mono text-xs uppercase tracking-widest rounded-none bg-ink text-paper hover:bg-ink-soft w-full sm:w-auto"
        >
          <Save className="w-3.5 h-3.5 mr-1.5" strokeWidth={2.5} />
          {saving ? "Saving..." : "Save & Return"}
        </Button>
      </div>
    </div>
  );
}
