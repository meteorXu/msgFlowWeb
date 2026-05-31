"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MessageSquare, ArrowLeft, ExternalLink } from "lucide-react";

interface Channel {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  monthlyCost: number;
}

interface Message {
  id: string;
  content: string | null;
  images: string | null;
  createdAt: string;
  feishuMsgId: string;
}

interface Subscription {
  channelId: string;
  expiresAt: string | null;
}

export default function ContentPage() {
  const params = useParams();
  const router = useRouter();
  const channelId = params.channelId as string;

  const [channel, setChannel] = useState<Channel | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!channelId) return;
    fetchData();
  }, [channelId]);

  async function fetchData() {
    try {
      const [channelRes, subscribedRes, contentRes] = await Promise.all([
        fetch(`/api/channels/${channelId}`),
        fetch("/api/channels/subscribed"),
        fetch(`/api/content/${channelId}`),
      ]);

      if (channelRes.ok) {
        const data = await channelRes.json();
        setChannel(data);
      }

      if (subscribedRes.ok) {
        const data = await subscribedRes.json();
        setSubscriptions(data);
      }

      if (contentRes.ok) {
        const data = await contentRes.json();
        setMessages(data.messages || []);
      }
    } catch (error) {
      console.error("Failed to fetch data:", error);
    } finally {
      setLoading(false);
    }
  }

  function isSubscribed(channelId: string) {
    return subscriptions.some((s) => s.channelId === channelId);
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

  if (!channel) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <h2 className="text-lg font-medium text-gray-900 mb-2">频道不存在</h2>
          <Button onClick={() => router.back()}>返回</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="sm" onClick={() => router.back()}>
          <ArrowLeft className="w-4 h-4 mr-1" />
          返回
        </Button>
        <div className="flex items-center gap-3 flex-1">
          <div className="w-12 h-12 bg-gray-100 rounded-xl flex items-center justify-center text-2xl">
            {channel.icon || "📢"}
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">{channel.name}</h1>
            <p className="text-sm text-gray-500">{channel.description || "暂无描述"}</p>
          </div>
        </div>
        {!isSubscribed(channel.id) && (
          <Badge variant="secondary">未订阅</Badge>
        )}
      </div>

      {/* Messages */}
      {messages.length === 0 ? (
        <Card className="p-12 text-center">
          <div className="w-14 h-14 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <MessageSquare className="w-7 h-7 text-gray-400" />
          </div>
          <h3 className="text-base font-medium text-gray-900 mb-1">暂无消息</h3>
          <p className="text-sm text-gray-500">该频道暂时没有消息</p>
        </Card>
      ) : (
        <div className="space-y-4">
          {messages.map((msg) => (
            <Card key={msg.id} className="p-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 bg-gray-100 rounded-lg flex items-center justify-center text-lg flex-shrink-0">
                  {channel.icon || "📢"}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-medium text-gray-900">{channel.name}</span>
                    <span className="text-xs text-gray-400 whitespace-nowrap">
                      {new Date(msg.createdAt).toLocaleString("zh-CN")}
                    </span>
                  </div>
                  <p className="text-sm text-gray-600 whitespace-pre-wrap break-words">
                    {msg.content || "暂无内容"}
                  </p>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}