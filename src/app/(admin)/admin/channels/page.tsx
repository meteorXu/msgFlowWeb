"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Plus, Edit2, Trash2, MessageSquare, X, Check, SendHorizontal } from "lucide-react";
import { ChannelNameSearch } from "@/components/channel-name-search";
import { createChannelNameMatcher } from "@/lib/channel-name-filter";
import {
  CHANNEL_ICON_OPTIONS,
  DEFAULT_CHANNEL_FORM_DATA,
  buildChannelPayload,
  firstChatId,
  parseChatIds,
  type ChannelFormData,
} from "@/lib/admin-channel-form";
import { formatZhCnDateTime, formatZhCnDate } from "@/lib/format-utils";

interface Channel {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  isActive: boolean;
  isListed: boolean;
  ocrEnabled: boolean;
  feishuChatIds: string;
  monthlyCost: number;
  weight: number;
  initTime: string | null;
  category: string | null;
  subscriberCount?: number;
  messageCount?: number;
  latestMessageAt?: string | null;
}

export default function AdminChannelsPage() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingChannel, setEditingChannel] = useState<Channel | null>(null);
  const [postingChannel, setPostingChannel] = useState<Channel | null>(null);
  const [manualMessage, setManualMessage] = useState("");
  const [postingMessage, setPostingMessage] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState<ChannelFormData>(DEFAULT_CHANNEL_FORM_DATA);

  // 频道搜索：纯客户端过滤。管理员按频道名或分类（news / research）查找。
  const [channelQuery, setChannelQuery] = useState("");
  const matchChannelName = useMemo(
    () => createChannelNameMatcher(channelQuery),
    [channelQuery],
  );
  const visibleChannels = useMemo(
    () => channels.filter((c) => matchChannelName(c.name, c.category)),
    [channels, matchChannelName],
  );
  const isFilteringChannels = channelQuery.trim().length > 0;
  const formRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (showForm && formRef.current) {
      // The admin layout has a 64px sticky header; offset the scroll so
      // the form title isn't hidden underneath it.
      const top = formRef.current.getBoundingClientRect().top + window.scrollY - 72;
      window.scrollTo({ top, behavior: "smooth" });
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
      const payload = buildChannelPayload(formData);
      const url = editingChannel
        ? `/api/admin/channels/${editingChannel.id}`
        : "/api/admin/channels";
      const method = editingChannel ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        toast.success(editingChannel ? "频道已更新" : "频道已创建");
        resetForm();
        fetchChannels();
      } else {
        // 展示服务端具体提示(如 chat_id 重复),而非笼统"保存失败"。
        const data = await res.json().catch(() => null);
        toast.error(data?.error || "保存失败");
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

  async function handlePostManualMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!postingChannel) return;
    const content = manualMessage.trim();
    if (!content) {
      toast.error("请输入消息内容");
      return;
    }

    setPostingMessage(true);
    try {
      const res = await fetch(`/api/admin/channels/${postingChannel.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        toast.error(data?.error || "插入消息失败");
        return;
      }
      setManualMessage("");
      setPostingChannel(null);
      toast.success("消息已写入 DB，用户刷新频道页即可看到");
      fetchChannels();
    } catch (error) {
      console.error("手动插入消息失败:", error);
      toast.error("插入消息失败");
    } finally {
      setPostingMessage(false);
    }
  }

  function startEdit(channel: Channel) {
    const chat = firstChatId(channel.feishuChatIds);
    setEditingChannel(channel);
    setFormData({
      name: channel.name,
      description: channel.description || "",
      icon: channel.icon || "",
      feishuChatIds: channel.feishuChatIds,
      chatId: chat.chat_id,
      chatGroupName: chat.chat_group_name || channel.name,
      monthlyCost: channel.monthlyCost,
      weight: channel.weight ?? 5,
      isActive: channel.isActive,
      isListed: channel.isListed,
      ocrEnabled: channel.ocrEnabled ?? true,
      isResearch: channel.category === "research",
      isNews: channel.category === "news",
      initTime: channel.initTime || "",
    });
    setShowForm(true);
  }

  function resetForm() {
    setEditingChannel(null);
    setFormData(DEFAULT_CHANNEL_FORM_DATA);
    setShowForm(false);
  }

  function startManualPost(channel: Channel) {
    setPostingChannel(channel);
    setManualMessage("");
    setShowForm(false);
    setEditingChannel(null);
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
      <header className="border-b-2 border-ink pb-4 mb-6 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 sm:gap-4">
        <div>
          <div className="flex items-baseline gap-2 mb-2">
            <span className="font-display italic text-ft-red text-lg font-black leading-none">§</span>
            <h1 className="font-serif-cn text-3xl md:text-4xl font-black tracking-tight leading-none">
              频道管理
            </h1>
          </div>
          <p className="font-serif-cn text-sm text-ink-mute mt-2">
            共{" "}
            {isFilteringChannels ? `${visibleChannels.length}/${channels.length}` : channels.length}{" "}
            个频道 · {visibleChannels.filter((c) => c.isListed).length} 上架 ·{" "}
            {visibleChannels.filter((c) => c.isActive).length} 启用
          </p>
        </div>
        <Button
          onClick={() => setShowForm(true)}
          disabled={showForm}
          className="h-11 sm:h-9 px-4 font-mono text-xs uppercase tracking-widest rounded-none bg-ink text-paper hover:bg-ink-soft self-start sm:self-auto"
        >
          <Plus className="w-3.5 h-3.5 mr-1.5" strokeWidth={2.5} />
          Add Channel
        </Button>
      </header>

      {/* Channel search — matches channel name or category (news / research) */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <ChannelNameSearch
          value={channelQuery}
          onChange={setChannelQuery}
          placeholder="搜索频道名称或分类"
          variant="editorial"
          className="w-full sm:w-96"
        />
        {isFilteringChannels && (
          <button
            type="button"
            onClick={() => setChannelQuery("")}
            className="font-mono text-[11px] uppercase tracking-widest text-ink-mute hover:text-ink underline"
          >
            清空搜索
          </button>
        )}
      </div>

      {/* Form (collapses to a newspaper-style boxed section) */}
      {showForm && (
        <div ref={formRef} className="border border-ink mb-8">
          <div className="border-b border-ink py-3 px-5 flex items-center justify-between bg-paper-tint">
            <h2 className="font-serif-cn text-lg font-bold">
              {editingChannel ? "编辑频道 · Edit" : "添加新频道 · New"}
            </h2>
            <button
              onClick={resetForm}
              className="h-9 px-2 font-mono text-[10px] uppercase tracking-widest text-ink-mute hover:text-ink inline-flex items-center"
            >
              <X className="w-3 h-3 inline mr-1" />
              Close
            </button>
          </div>
          <form onSubmit={handleSave} className="p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="name" className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                  频道名称 · Name
                </Label>
                <Input
                  id="name"
                  name="name"
                  autoComplete="off"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  required
                  className="h-11 sm:h-8 md:text-sm rounded-none border-ink/20 focus-visible:border-ink"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="icon" className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                  图标 · Icon
                </Label>
                <div className="flex items-center gap-2">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center border border-ink/20 bg-paper-tint text-2xl sm:h-8 sm:w-8 sm:text-xl">
                    {formData.icon || "📢"}
                  </div>
                  <Input
                    id="icon"
                    name="icon"
                    autoComplete="off"
                    value={formData.icon}
                    onChange={(e) => setFormData({ ...formData, icon: e.target.value })}
                    placeholder="自定义 emoji"
                    className="h-11 rounded-none border-ink/20 md:text-sm sm:h-8 focus-visible:border-ink"
                  />
                </div>
                <div className="h-48 overflow-y-auto border border-ink/10 bg-paper-tint p-1 pr-0">
                  <div className="grid grid-cols-8 gap-1 pr-1 sm:grid-cols-12">
                    {CHANNEL_ICON_OPTIONS.map((icon) => (
                      <button
                        key={icon}
                        type="button"
                        onClick={() => setFormData({ ...formData, icon })}
                        aria-label={`选择图标 ${icon}`}
                        className={`flex h-9 items-center justify-center border text-lg transition-colors hover:border-ink hover:bg-paper-tint ${
                          formData.icon === icon
                            ? "border-ink bg-ink text-paper"
                            : "border-ink/15 bg-paper text-ink"
                        }`}
                      >
                        {icon}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="description" className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                频道描述 · Description
              </Label>
              <Input
                id="description"
                name="description"
                autoComplete="off"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                className="h-11 sm:h-8 md:text-sm rounded-none border-ink/20 focus-visible:border-ink"
              />
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <div className="space-y-1.5">
                <Label htmlFor="chatId" className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                  飞书 Chat ID · chat_id
                </Label>
                <Input
                  id="chatId"
                  name="chatId"
                  autoComplete="off"
                  value={formData.chatId}
                  onChange={(e) => setFormData({ ...formData, chatId: e.target.value })}
                  placeholder="oc_xxx"
                  required
                  className="h-11 sm:h-8 font-mono text-sm md:text-sm rounded-none border-ink/20 focus-visible:border-ink"
                />
                <p className="font-mono text-[10px] text-ink-mute">直接填写飞书 chat_id，保存时自动生成同步配置</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="chatGroupName" className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                  群名称 · chat_group_name
                </Label>
                <Input
                  id="chatGroupName"
                  name="chatGroupName"
                  autoComplete="off"
                  value={formData.chatGroupName}
                  onChange={(e) => setFormData({ ...formData, chatGroupName: e.target.value })}
                  placeholder={formData.name || "默认使用频道名称"}
                  className="h-11 sm:h-8 md:text-sm rounded-none border-ink/20 focus-visible:border-ink"
                />
                <p className="font-mono text-[10px] text-ink-mute">为空时默认使用频道名称</p>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="monthlyCost" className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                  每月费用 · Cost (积分)
                </Label>
                <Input
                  id="monthlyCost"
                  name="monthlyCost"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  value={formData.monthlyCost}
                  onChange={(e) => setFormData({ ...formData, monthlyCost: parseInt(e.target.value) || 0 })}
                  className="h-11 sm:h-8 md:text-sm rounded-none border-ink/20 focus-visible:border-ink"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="weight" className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                  推荐权重 · Weight
                </Label>
                <Input
                  id="weight"
                  name="weight"
                  type="number"
                  inputMode="numeric"
                  value={formData.weight}
                  onChange={(e) => setFormData({ ...formData, weight: parseInt(e.target.value) || 0 })}
                  className="h-11 sm:h-8 md:text-sm rounded-none border-ink/20 focus-visible:border-ink"
                />
                <p className="font-mono text-[10px] text-ink-mute">默认 5，越大越靠前</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="initTime" className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                  同步起始时间 · Init Time
                </Label>
                <Input
                  id="initTime"
                  name="initTime"
                  type="datetime-local"
                  value={formData.initTime}
                  onChange={(e) => setFormData({ ...formData, initTime: e.target.value })}
                  className="h-11 sm:h-8 md:text-sm rounded-none border-ink/20 focus-visible:border-ink"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="flex items-start gap-3 border border-sky-300 bg-sky-50 px-4 py-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.isResearch}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      isResearch: e.target.checked,
                      isListed: e.target.checked ? false : formData.isListed,
                    })
                  }
                  className="mt-1 h-4 w-4 accent-sky-700"
                />
                <span>
                  <span className="block font-mono text-[10px] uppercase tracking-widest text-sky-800">
                    智库频道 · Research
                  </span>
                  <span className="mt-1 block text-sm text-sky-900">
                    勾选后进入智库频道，普通上架自动关闭
                  </span>
                </span>
              </label>
              <label
                className={`flex items-start gap-3 border border-ink/15 bg-paper-tint px-4 py-3 ${
                  formData.isResearch ? "cursor-not-allowed opacity-55" : "cursor-pointer"
                }`}
              >
                <input
                  type="checkbox"
                  checked={formData.isNews}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      isNews: e.target.checked,
                      isResearch: e.target.checked ? false : formData.isResearch,
                    })
                  }
                  className="mt-1 h-4 w-4 accent-ink"
                />
                <span>
                  <span className="block font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                    新闻频道 · News
                  </span>
                  <span className="mt-1 block text-sm text-ink-soft">
                    7×24 快讯独立入口展示，不进入直播间与 KOL 统计口径
                  </span>
                </span>
              </label>
              <label
                className={`flex items-start gap-3 border border-ink/15 bg-paper-tint px-4 py-3 ${
                  formData.isResearch ? "cursor-not-allowed opacity-55" : "cursor-pointer"
                }`}
              >
                <input
                  type="checkbox"
                  checked={!formData.isResearch && formData.isListed}
                  disabled={formData.isResearch}
                  onChange={(e) => setFormData({ ...formData, isListed: e.target.checked })}
                  className="mt-1 h-4 w-4 accent-ink"
                />
                <span>
                  <span className="block font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                    上架状态 · Listed
                  </span>
                  <span className="mt-1 block text-sm text-ink-soft">
                    {formData.isResearch ? "智库频道不进入普通订阅列表" : "上架后才会在客户端展示并允许订阅"}
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-3 border border-ink/15 bg-paper-tint px-4 py-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.isActive}
                  onChange={(e) => setFormData({ ...formData, isActive: e.target.checked })}
                  className="mt-1 h-4 w-4 accent-ink"
                />
                <span>
                  <span className="block font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                    启用状态 · Active
                  </span>
                  <span className="mt-1 block text-sm text-ink-soft">
                    停用后同步和访问都会视为不可用
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-3 border border-ink/15 bg-paper-tint px-4 py-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.ocrEnabled}
                  onChange={(e) => setFormData({ ...formData, ocrEnabled: e.target.checked })}
                  className="mt-1 h-4 w-4 accent-ink"
                />
                <span>
                  <span className="block font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                    图片 OCR · OCR
                  </span>
                  <span className="mt-1 block text-sm text-ink-soft">
                    取消勾选后，该频道图片跳过 OCR，仅保留结构化图片记录（用于图片量过大的频道）
                  </span>
                </span>
              </label>
            </div>
            <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-ink/10">
              <Button
                type="submit"
                className="h-11 sm:h-9 px-4 font-mono text-xs uppercase tracking-widest rounded-none bg-ink text-paper hover:bg-ink-soft"
              >
                <Check className="w-3.5 h-3.5 mr-1.5" strokeWidth={2.5} />
                {editingChannel ? "Save" : "Create"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={resetForm}
                className="h-11 sm:h-9 px-4 font-mono text-xs uppercase tracking-widest rounded-none border-ink/20"
              >
                Cancel
              </Button>
            </div>
          </form>
        </div>
      )}

      {postingChannel && (
        <div className="mb-8 border border-ink">
          <div className="border-b border-ink bg-paper-tint px-5 py-3 flex items-center justify-between">
            <div>
              <h2 className="font-serif-cn text-lg font-bold">
                手动插入消息 · {postingChannel.icon || "📢"} {postingChannel.name}
              </h2>
              <p className="mt-1 font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                createdAt = now · 写入 Message 表 · 用户频道页按时间倒序展示
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPostingChannel(null);
                setManualMessage("");
              }}
              className="h-9 px-2 font-mono text-[10px] uppercase tracking-widest text-ink-mute hover:text-ink inline-flex items-center"
            >
              <X className="w-3 h-3 inline mr-1" />
              Close
            </button>
          </div>
          <form onSubmit={handlePostManualMessage} className="p-4 sm:p-5 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="manualMessage" className="font-mono text-[10px] uppercase tracking-widest text-ink-mute">
                消息正文 · Content
              </Label>
              <textarea
                id="manualMessage"
                value={manualMessage}
                onChange={(e) => setManualMessage(e.target.value)}
                rows={8}
                maxLength={20000}
                required
                className="w-full resize-y border border-ink/20 bg-paper px-3 py-2 font-serif-cn text-sm leading-7 text-ink outline-none focus:border-ink"
                placeholder="输入要展示给用户的频道消息，支持多行文本。"
              />
              <p className="font-mono text-[10px] text-ink-mute">
                {manualMessage.length.toLocaleString()} / 20,000 字符
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-ink/10">
              <Button
                type="submit"
                disabled={postingMessage}
                className="h-11 sm:h-9 px-4 font-mono text-xs uppercase tracking-widest rounded-none bg-ink text-paper hover:bg-ink-soft"
              >
                <SendHorizontal className="w-3.5 h-3.5 mr-1.5" strokeWidth={2.5} />
                {postingMessage ? "Posting..." : "Insert Message"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setPostingChannel(null);
                  setManualMessage("");
                }}
                className="h-11 sm:h-9 px-4 font-mono text-xs uppercase tracking-widest rounded-none border-ink/20"
              >
                Cancel
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Channel list — newspaper rows */}
      <div className="border-t border-ink">
        {channels.length === 0 ? (
          <div className="border-b border-ink/15 py-16 text-center">
            <p className="font-display italic text-3xl text-ink-mute mb-2">No Channels</p>
            <p className="font-serif-cn text-sm text-ink-mute">点击「Add Channel」开始创建</p>
          </div>
        ) : visibleChannels.length === 0 ? (
          <div className="border-b border-ink/15 py-16 text-center">
            <p className="font-display italic text-3xl text-ink-mute mb-2">No Match</p>
            <p className="font-serif-cn text-sm text-ink-mute">
              没有找到包含「{channelQuery.trim()}」的频道
            </p>
            <button
              type="button"
              onClick={() => setChannelQuery("")}
              className="mt-3 font-mono text-[11px] uppercase tracking-widest text-ink underline"
            >
              清空搜索
            </button>
          </div>
        ) : (
          visibleChannels.map((channel, idx) => {
            const num = String(idx + 1).padStart(2, "0");
            const chatIds = parseChatIds(channel.feishuChatIds);
            return (
              <article
                key={channel.id}
                className={`group relative border-b border-ink/15 hover:bg-paper-tint transition-colors ${
                  !channel.isActive || !channel.isListed ? "opacity-50" : ""
                }`}
              >
                <div className="py-4 sm:py-5 px-1">
                  {/* Row 1: number + main info + price (mobile-friendly flex) */}
                  <div className="flex items-start gap-3 sm:gap-4">
                    <span className="font-display italic text-2xl sm:text-3xl md:text-4xl font-black text-ink leading-none flex-shrink-0 w-6 sm:w-auto">
                      {num}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-baseline gap-2 mb-1.5 flex-wrap">
                        <span className="text-xl">{channel.icon || "📢"}</span>
                        <h3 className="font-serif-cn text-lg font-bold text-ink leading-tight">
                          {channel.name}
                        </h3>
                        {!channel.isActive && (
                          <span className="font-mono text-[10px] uppercase tracking-widest text-ink-mute border border-ink-mute/40 px-1.5 py-0.5">
                            Inactive
                          </span>
                        )}
                        {channel.isListed ? (
                          <span className="font-mono text-[10px] uppercase tracking-widest text-emerald-700 border border-emerald-600/40 bg-emerald-50 px-1.5 py-0.5">
                            上架
                          </span>
                        ) : (
                          <span className="font-mono text-[10px] uppercase tracking-widest text-ft-red border border-ft-red/40 bg-ft-red/5 px-1.5 py-0.5">
                            下架
                          </span>
                        )}
                        {channel.ocrEnabled === false && (
                          <span className="font-mono text-[10px] uppercase tracking-widest text-amber-700 border border-amber-600/40 bg-amber-50 px-1.5 py-0.5">
                            OCR 关
                          </span>
                        )}
                      </div>
                      {channel.description && (
                        <p className="font-serif-cn text-xs text-ink-soft line-clamp-1 mb-2">
                          {channel.description}
                        </p>
                      )}
                      <div className="font-mono text-[11px] text-ink-mute space-y-0.5">
                        <p className="flex items-center gap-1">
                          <MessageSquare className="w-3 h-3" />
                          飞书频道 · {chatIds.length} 个
                        </p>
                        {chatIds.slice(0, 2).map((c, i) => (
                          <p key={i} className="truncate pl-4 text-ink-pale">
                            {c.chat_group_name ? `${c.chat_group_name}: ` : ""}{c.chat_id}
                          </p>
                        ))}
                        {chatIds.length > 2 && (
                          <p className="pl-4 text-ink-pale">+{chatIds.length - 2} more...</p>
                        )}
                      </div>
                      <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-[10px] uppercase tracking-wider text-ink-mute sm:max-w-xl">
                        <div className="border border-ink/10 bg-paper px-2 py-1.5">
                          <span className="block text-ink-pale">Subscribers</span>
                          <span className="text-sm font-bold text-ink tabular-nums">
                            {(channel.subscriberCount ?? 0).toLocaleString()}
                          </span>
                        </div>
                        <div className="border border-ink/10 bg-paper px-2 py-1.5">
                          <span className="block text-ink-pale">Messages</span>
                          <span className="text-sm font-bold text-ink tabular-nums">
                            {(channel.messageCount ?? 0).toLocaleString()}
                          </span>
                        </div>
                        <div className="border border-ink/10 bg-paper px-2 py-1.5">
                          <span className="block text-ink-pale">Latest</span>
                          <span className="text-xs font-bold text-ink tabular-nums">
                            {channel.latestMessageAt ? formatZhCnDateTime(channel.latestMessageAt, {
                              month: "2-digit",
                              day: "2-digit",
                              hour: "2-digit",
                              minute: "2-digit",
                            }) : "—"}
                          </span>
                        </div>
                      </div>
                    </div>
                    {/* Price + weight — on mobile: top-right of row 1; on desktop: its own column */}
                    <div className="text-right flex-shrink-0">
                      <p className="font-display text-2xl font-black leading-none text-ink">
                        {channel.monthlyCost}
                      </p>
                      <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute mt-1">
                        积分 / 月
                      </p>
                      <p className="font-mono text-[10px] uppercase tracking-wider text-ft-red mt-2">
                        W {channel.weight ?? 5}
                      </p>
                      {channel.initTime && (
                        <p className="font-mono text-[10px] text-ink-pale mt-1 hidden sm:block">
                          {formatZhCnDate(channel.initTime)}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Row 2: actions + mobile init time */}
                  <div className="mt-3 pl-9 sm:pl-0 flex items-center gap-2">
                    {channel.initTime && (
                      <p className="font-mono text-[10px] text-ink-pale sm:hidden">
                        起始 · {formatZhCnDate(channel.initTime)}
                      </p>
                    )}
                    <div className="ml-auto flex gap-2">
                      <button
                        onClick={() => startManualPost(channel)}
                        className="h-9 sm:h-8 px-3 font-mono text-[10px] uppercase tracking-widest border border-sky-700 text-sky-800 hover:bg-sky-800 hover:text-paper transition-colors flex items-center justify-center gap-1"
                      >
                        <SendHorizontal className="w-3 h-3" />
                        Post
                      </button>
                      <button
                        onClick={() => startEdit(channel)}
                        className="h-9 sm:h-8 px-3 font-mono text-[10px] uppercase tracking-widest border border-ink text-ink hover:bg-ink hover:text-paper transition-colors flex items-center justify-center gap-1"
                      >
                        <Edit2 className="w-3 h-3" />
                        Edit
                      </button>
                      <button
                        onClick={() => handleDelete(channel.id)}
                        className="h-9 sm:h-8 px-3 font-mono text-[10px] uppercase tracking-widest border border-ft-red text-ft-red hover:bg-ft-red hover:text-paper transition-colors flex items-center justify-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        Delete
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>

      <footer className="mt-12 pt-4 border-t border-ink flex items-baseline justify-between">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
          © 编辑部 · Channels
        </p>
        <p className="font-display italic text-xs text-ink-mute">
          All the channels that fit the feed.
        </p>
      </footer>
    </div>
  );
}
