"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Users, Edit2, Check, X, Trash2, ChevronDown, ChevronUp, FileText } from "lucide-react";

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
  points: number;
  inviteCode: string;
  createdAt: string;
  subscriptions: { id: string; channelId: string }[];
  invitedCount: number;
  subscriptionDetails?: Subscription[];
}

export default function AdminUsersPage() {
  const router = useRouter();
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [expandedUser, setExpandedUser] = useState<string | null>(null);
  const [unsubcribing, setUnsubscribing] = useState<string | null>(null);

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

  function startEdit(user: User) {
    setEditingId(user.id);
    setEditValue(user.points.toString());
  }

  function cancelEdit() {
    setEditingId(null);
    setEditValue("");
  }

  async function saveEdit(userId: string) {
    const newPoints = parseInt(editValue, 10);
    if (isNaN(newPoints) || newPoints < 0) {
      toast.error("请输入有效的积分数量");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, points: newPoints }),
      });

      if (res.ok) {
        toast.success("积分已更新");
        setUsers((prev) =>
          prev.map((u) => (u.id === userId ? { ...u, points: newPoints } : u))
        );
        setEditingId(null);
      } else {
        toast.error("更新失败");
      }
    } catch {
      toast.error("发生错误");
    } finally {
      setSaving(false);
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

    setUnsubscribing(subscriptionId);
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
      setUnsubscribing(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
          <p className="text-gray-500">加载中...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-8">
      {/* Page Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 bg-green-100 rounded-xl flex items-center justify-center">
            <Users className="w-6 h-6 text-green-600" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">用户管理</h1>
            <p className="text-sm text-gray-500">共 {users.length} 位用户</p>
          </div>
        </div>
      </div>

      {/* Users Table Card */}
      <Card className="p-0">
        <CardContent className="p-0">
          {users.length === 0 ? (
            <div className="p-12 text-center">
              <div className="w-14 h-14 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
                <Users className="w-7 h-7 text-gray-400" />
              </div>
              <h3 className="text-base font-medium text-gray-900 mb-1">暂无用户</h3>
              <p className="text-sm text-gray-500">还没有用户注册</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr className="border-b">
                    <th className="text-left py-3 px-4 font-medium text-gray-600">邮箱</th>
                    <th className="text-left py-3 px-4 font-medium text-gray-600">积分</th>
                    <th className="text-left py-3 px-4 font-medium text-gray-600">订阅数</th>
                    <th className="text-left py-3 px-4 font-medium text-gray-600">邀请</th>
                    <th className="text-left py-3 px-4 font-medium text-gray-600">邀请码</th>
                    <th className="text-left py-3 px-4 font-medium text-gray-600">注册时间</th>
                    <th className="text-left py-3 px-4 font-medium text-gray-600">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((user) => (
                    <tr key={user.id} className="border-b hover:bg-gray-50">
                      <td className="py-3 px-4 font-medium text-gray-900">{user.email}</td>
                      <td className="py-3 px-4">
                        {editingId === user.id ? (
                          <Input
                            type="number"
                            min="0"
                            value={editValue}
                            onChange={(e) => setEditValue(e.target.value)}
                            className="w-24 h-8"
                          />
                        ) : (
                          <Badge variant="secondary">{user.points}</Badge>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <button
                          onClick={() => toggleExpandUser(user.id)}
                          className="flex items-center gap-1 text-blue-600 hover:text-blue-700"
                        >
                          {user.subscriptions.length}
                          {expandedUser === user.id ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </button>
                        {expandedUser === user.id && user.subscriptionDetails && (
                          <div className="mt-2 space-y-1 bg-gray-50 rounded-lg p-2 text-left">
                            {user.subscriptionDetails.map((sub) => (
                              <div
                                key={sub.id}
                                className="flex items-center justify-between py-1"
                              >
                                <span className="text-sm">
                                  {sub.channelIcon || "📢"} {sub.channelName}
                                </span>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    handleUnsubscribe(sub.id, user.id)
                                  }
                                  disabled={unsubcribing === sub.id}
                                  className="h-6 px-2 text-red-500 hover:text-red-700 hover:bg-red-50"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </Button>
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-gray-600">{user.invitedCount}</td>
                      <td className="py-3 px-4">
                        <code className="text-xs bg-gray-100 px-2 py-1 rounded font-mono text-gray-700">
                          {user.inviteCode}
                        </code>
                      </td>
                      <td className="py-3 px-4 text-gray-500">
                        {new Date(user.createdAt).toLocaleDateString("zh-CN")}
                      </td>
                      <td className="py-3 px-4">
                        {editingId === user.id ? (
                          <div className="flex gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => saveEdit(user.id)}
                              disabled={saving}
                              className="h-8 w-8 p-0"
                            >
                              <Check className="w-4 h-4 text-green-600" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={cancelEdit}
                              className="h-8 w-8 p-0"
                            >
                              <X className="w-4 h-4 text-gray-400" />
                            </Button>
                          </div>
                        ) : (
                          <div className="flex gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => startEdit(user)}
                              className="h-8 w-8 p-0"
                            >
                              <Edit2 className="w-4 h-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => router.push(`/admin/users/${user.id}`)}
                              className="h-8 w-8 p-0"
                            >
                              <FileText className="w-4 h-4" />
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}