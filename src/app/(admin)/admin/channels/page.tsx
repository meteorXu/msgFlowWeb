"use client";

// Force dynamic rendering to prevent Next.js from trying to prerender this page at build time
export const dynamic = "force-dynamic";
export const dynamicParams = true;

import { useState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Plus, Edit2, Trash2, MessageSquare } from "lucide-react";

interface Channel {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  isActive: boolean;
  feishuChatIds: string;
  monthlyCost: number;
  initTime: string | null;
}

interface ParsedChatId {
  chat_id: string;
  chat_group_name?: string;
}

function parseChatIds(chatIdsStr: string): ParsedChatId[] {
  try {
    const parsed = JSON.parse(chatIdsStr);
    if (Array.isArray(parsed)) return parsed;
    // Maybe it's comma-separated strings
    return parsed.split(",").map((id: string) => ({ chat_id: id.trim() }));
  } catch {
    // Maybe it's just a single string
    if (chatIdsStr.includes(",")) {
      return chatIdsStr.split(",").map((id: string) => ({ chat_id: id.trim() }));
    }
    return [{ chat_id: chatIdsStr }];
  }
}

export default function AdminChannelsPage() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingChannel, setEditingChannel] = useState<Channel | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState({
    name: "",
    description: "",
    icon: "",
    feishuChatIds: "",
    monthlyCost: 10,
    initTime: "",
  });
  const formRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (showForm && formRef.current) {
      formRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [showForm]);

  useEffect(() => {
    fetchChannels();
  }, []);

  async function fetchChannels() {
    try {
      const res = await fetch("/api/admin/channels");
      if (res.ok) {
        const data = await res.json();
        setChannels(data);
      } else if (res.status === 401) {
        toast.error("请先登录");
        window.location.href = "/admin/login";
      }
    } catch (error) {
      console.error("获取频道失败:", error);
    } finally {
      setLoading(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    try {
      const url = editingChannel
        ? `/api/admin/channels/${editingChannel.id}`
        : "/api/admin/channels";
      const method = editingChannel ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });

      if (res.ok) {
        toast.success(editingChannel ? "频道已更新" : "频道已创建");
        resetForm();
        fetchChannels();
      } else {
        toast.error("保存失败");
      }
    } catch {
      toast.error("发生错误");
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("确定要删除这个频道吗？")) return;

    try {
      const res = await fetch(`/api/admin/channels/${id}`, { method: "DELETE" });
      if (res.ok) {
        toast.success("频道已删除");
        fetchChannels();
      } else {
        toast.error("删除失败");
      }
    } catch {
      toast.error("发生错误");
    }
  }

  function startEdit(channel: Channel) {
    setEditingChannel(channel);
    setFormData({
      name: channel.name,
      description: channel.description || "",
      icon: channel.icon || "",
      feishuChatIds: channel.feishuChatIds,
      monthlyCost: channel.monthlyCost,
      initTime: channel.initTime || "",
    });
    setShowForm(true);
  }

  function resetForm() {
    setEditingChannel(null);
    setFormData({ name: "", description: "", icon: "", feishuChatIds: "", monthlyCost: 10, initTime: "" });
    setShowForm(false);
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
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">频道管理</h1>
          <p className="text-sm text-gray-500 mt-1">共 {channels.length} 个频道</p>
        </div>
        <Button onClick={() => setShowForm(true)} disabled={showForm}>
          <Plus className="w-4 h-4 mr-2" />
          添加频道
        </Button>
      </div>

      {showForm && (
        <div ref={formRef}>
        <Card className="p-6">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
              <Plus className="w-5 h-5 text-blue-600" />
            </div>
            <h2 className="text-lg font-semibold text-gray-900">
              {editingChannel ? "编辑频道" : "添加新频道"}
            </h2>
          </div>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="name">频道名称</Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="icon">图标 (emoji)</Label>
                <Input
                  id="icon"
                  value={formData.icon}
                  onChange={(e) => setFormData({ ...formData, icon: e.target.value })}
                  placeholder="例如：📢"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="description">频道描述</Label>
              <Input
                id="description"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="feishuChatIds">飞书 Chat ID</Label>
              <Input
                id="feishuChatIds"
                value={formData.feishuChatIds}
                onChange={(e) => setFormData({ ...formData, feishuChatIds: e.target.value })}
                placeholder='[{"chat_id":"oc_xxx","chat_group_name":"名称"}]'
                required
                className="font-mono text-sm"
              />
              <p className="text-xs text-gray-500">支持JSON数组格式或单个ID</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="monthlyCost">每月费用 (积分)</Label>
              <Input
                id="monthlyCost"
                type="number"
                min="0"
                value={formData.monthlyCost}
                onChange={(e) => setFormData({ ...formData, monthlyCost: parseInt(e.target.value) || 0 })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="initTime">同步起始时间</Label>
              <Input
                id="initTime"
                type="datetime-local"
                value={formData.initTime}
                onChange={(e) => setFormData({ ...formData, initTime: e.target.value })}
              />
              <p className="text-xs text-gray-500">留空则从最新消息开始，仅首次同步生效</p>
            </div>
            <div className="flex gap-2 pt-2">
              <Button type="submit">{editingChannel ? "保存修改" : "创建频道"}</Button>
              <Button type="button" variant="outline" onClick={resetForm}>
                取消
              </Button>
            </div>
          </form>
        </Card>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {channels.map((channel) => {
          const chatIds = parseChatIds(channel.feishuChatIds);
          return (
            <Card
              key={channel.id}
              className={`group relative flex flex-col p-5 transition-all duration-200 hover:border-gray-300 hover:shadow-md ${
                !channel.isActive ? "opacity-60" : ""
              }`}
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-3 mb-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-12 h-12 bg-gray-100 rounded-xl flex items-center justify-center text-2xl flex-shrink-0">
                    {channel.icon || "📢"}
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-medium text-gray-900 truncate">{channel.name}</h3>
                    <p className="text-sm text-gray-500 line-clamp-1">
                      {channel.description || "暂无描述"}
                    </p>
                  </div>
                </div>
                {!channel.isActive && (
                  <Badge variant="destructive" className="text-xs flex-shrink-0">
                    已停用
                  </Badge>
                )}
              </div>

              {/* Chat IDs */}
              <div className="flex-1 min-w-0 mb-4">
                <div className="bg-gray-50 rounded-lg p-3 space-y-1">
                  <p className="text-xs font-medium text-gray-500 flex items-center gap-1">
                    <MessageSquare className="w-3 h-3" />
                    飞书频道 ({chatIds.length})
                  </p>
                  {chatIds.slice(0, 2).map((chat, idx) => (
                    <p key={idx} className="text-xs text-gray-600 font-mono truncate">
                      {chat.chat_group_name && `${chat.chat_group_name}: `}
                      {chat.chat_id}
                    </p>
                  ))}
                  {chatIds.length > 2 && (
                    <p className="text-xs text-gray-400">+{chatIds.length - 2} 更多...</p>
                  )}
                </div>
              </div>

              {/* Footer */}
              <div className="flex items-center justify-between pt-4 border-t border-gray-100">
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-medium text-amber-600">
                    💰 {channel.monthlyCost} 积分/月
                  </span>
                  {channel.initTime && (
                    <span className="text-xs text-gray-400">
                      起始: {new Date(channel.initTime).toLocaleString("zh-CN")}
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => startEdit(channel)}
                  >
                    <Edit2 className="w-3 h-3 mr-1" />
                    编辑
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-red-600 hover:text-red-700 hover:border-red-200"
                    onClick={() => handleDelete(channel.id)}
                  >
                    <Trash2 className="w-3 h-3" />
                  </Button>
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      {channels.length === 0 && (
        <Card className="p-12 text-center">
          <MessageSquare className="w-12 h-12 mx-auto text-gray-400 mb-4" />
          <h3 className="text-lg font-medium text-gray-900 mb-2">暂无频道</h3>
          <p className="text-gray-500">点击「添加频道」开始创建</p>
        </Card>
      )}
    </div>
  );
}