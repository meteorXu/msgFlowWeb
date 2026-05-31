"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { ArrowLeft, Save } from "lucide-react";

interface ChannelStatus {
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  subscribed: boolean;
}

interface UserDetail {
  id: string;
  email: string;
  points: number;
  inviteCode: string;
  createdAt: string;
  invitedCount: number;
  channels: ChannelStatus[];
}

export default function AdminUserDetailPage() {
  const params = useParams();
  const router = useRouter();
  const userId = params.userId as string;

  const [user, setUser] = useState<UserDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);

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
        // revert on failure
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

  async function handleSave() {
    if (!user) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ points: user.points }),
      });
      if (res.ok) {
        toast.success("保存成功");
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

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto" />
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="w-full space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="sm" onClick={() => router.back()}>
          <ArrowLeft className="w-4 h-4 mr-1" />
          返回
        </Button>
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">用户详情</h1>
          <p className="text-sm text-gray-500">{user.email}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <p className="text-sm text-gray-500 mb-1">积分</p>
          <p className="text-2xl font-semibold">{user.points}</p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-gray-500 mb-1">订阅频道数</p>
          <p className="text-2xl font-semibold">
            {user.channels.filter((c) => c.subscribed).length}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-gray-500 mb-1">邀请人数</p>
          <p className="text-2xl font-semibold">{user.invitedCount}</p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-gray-500 mb-1">注册时间</p>
          <p className="text-base font-medium">
            {new Date(user.createdAt).toLocaleDateString("zh-CN")}
          </p>
        </Card>
      </div>

      <Card className="p-6">
        <div className="mb-4">
          <h2 className="text-lg font-semibold text-gray-900">频道权限</h2>
          <p className="text-sm text-gray-500">点击切换订阅状态（管理员可强制启用/禁用）</p>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {user.channels.map((ch) => (
            <div
              key={ch.channelId}
              className={`flex items-center gap-2 p-3 rounded-lg border transition-colors ${
                ch.subscribed
                  ? "border-green-200 bg-green-50"
                  : "border-gray-200 bg-gray-50 opacity-60"
              }`}
            >
              <span className="text-lg">{ch.channelIcon || "📢"}</span>
              <span className="flex-1 text-sm font-medium text-gray-700 truncate">
                {ch.channelName}
              </span>
              <button
                onClick={() => handleToggleChannel(ch.channelId)}
                disabled={toggling}
                className={`w-10 h-5 rounded-full transition-colors ${
                  ch.subscribed
                    ? "bg-green-500 justify-end"
                    : "bg-gray-300 justify-start"
                }`}
                style={{ padding: "2px", display: "flex", alignItems: "center" }}
              >
                <div className="w-4 h-4 rounded-full bg-white shadow" />
              </button>
            </div>
          ))}
        </div>
      </Card>

      <div className="flex justify-end">
        <Button onClick={handleSave} disabled={saving}>
          <Save className="w-4 h-4 mr-2" />
          {saving ? "保存中..." : "保存并返回"}
        </Button>
      </div>
    </div>
  );
}