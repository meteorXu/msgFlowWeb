"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Check, Sparkles, Zap, ArrowRight, Users, Clock, Star } from "lucide-react";

interface Channel {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  monthlyCost: number;
  isActive: boolean;
  subscriberCount?: number;
  latestMessageAt?: string | null;
}

interface Subscription {
  channelId: string;
  expiresAt: string | null;
}

export default function ChannelsPage() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [subscribing, setSubscribing] = useState<string | null>(null);
  const [userPoints, setUserPoints] = useState(0);

  useEffect(() => {
    fetchData();
  }, []);

  async function fetchData() {
    try {
      const [channelsRes, subscribedRes, userRes] = await Promise.all([
        fetch("/api/channels"),
        fetch("/api/channels/subscribed"),
        fetch("/api/user/points"),
      ]);

      if (channelsRes.ok) {
        const data = await channelsRes.json();
        setChannels(data);
      }
      if (subscribedRes.ok) {
        const data = await subscribedRes.json();
        setSubscriptions(data);
      }
      if (userRes.ok) {
        const data = await userRes.json();
        setUserPoints(data.points);
      }
    } catch (error) {
      console.error("Failed to fetch data:", error);
    } finally {
      setLoading(false);
    }
  }

  async function handleSubscribe(channelId: string, cost: number) {
    const subscribed = isSubscribed(channelId);

    if (subscribed) {
      if (!confirm("确定要取消订阅该频道吗？")) return;
      setSubscribing(channelId);
      try {
        const res = await fetch("/api/channels/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channelId }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.refundAmount > 0) {
            toast.success(`已取消订阅，退款 ${data.refundAmount} 积分`);
          } else {
            toast.success("已取消订阅");
          }
          await fetchData();
        } else {
          toast.error("取消订阅失败");
        }
      } catch {
        toast.error("发生错误");
      } finally {
        setSubscribing(null);
      }
      return;
    }

    if (userPoints < cost) {
      toast.error("积分不足");
      return;
    }

    setSubscribing(channelId);
    try {
      const res = await fetch("/api/channels/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelId }),
      });

      if (res.ok) {
        toast.success("订阅成功！");
        fetchData();
      } else {
        const data = await res.json();
        toast.error(data.error || "订阅失败");
      }
    } catch {
      toast.error("发生错误");
    } finally {
      setSubscribing(null);
    }
  }

  function isSubscribed(channelId: string) {
    return subscriptions.some((s) => s.channelId === channelId);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="flex flex-col items-center gap-4">
          <div className="w-8 h-8 border-2 border-gray-200 border-t-gray-500 rounded-full animate-spin" />
          <p className="text-sm text-gray-500">加载中...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      {/* Page Header */}
      <div className="mb-8">
        <h1 className="text-2xl font-semibold text-gray-900 mb-1">探索频道</h1>
        <p className="text-sm text-gray-500">精选大V内容，第一时间获取有价值信息</p>
      </div>

      {/* Points Banner - clean white card with amber accent */}
      <div className="bg-white rounded-2xl p-5 mb-8 flex items-center justify-between border border-gray-100 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-gray-50 rounded-xl flex items-center justify-center">
            <Zap className="w-5 h-5 text-gray-500" />
          </div>
          <div>
            <p className="text-sm text-gray-400">我的积分余额</p>
            <p className="text-xl font-semibold text-gray-900">{userPoints} 积分</p>
          </div>
        </div>
        <Badge variant="outline" className="border-gray-200 text-gray-600 bg-gray-50">
          <Star className="w-3 h-3 mr-1" />
          订阅获取最新内容
        </Badge>
      </div>

      {/* Empty State */}
      {channels.length === 0 && (
        <div className="flex flex-col items-center justify-center py-24 px-4">
          <div className="w-16 h-16 bg-gray-100 rounded-2xl flex items-center justify-center mb-4">
            <Sparkles className="w-8 h-8 text-gray-400" />
          </div>
          <h3 className="text-lg font-medium text-gray-900 mb-1">暂无频道</h3>
          <p className="text-sm text-gray-500">暂时没有可订阅的频道，请稍后再试</p>
        </div>
      )}

      {/* Channel Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {channels.map((channel) => {
          const subscribed = isSubscribed(channel.id);
          return (
            <Card
              key={channel.id}
              className="group relative bg-white border border-gray-100 transition-all duration-300 hover:shadow-md hover:-translate-y-0.5"
            >
              <div className="p-5">
                {/* Header: Icon + Badge */}
                <div className="flex items-start justify-between mb-4">
                  <div className="relative">
                    {/* Icon: white bg, colored border */}
                    <div className="w-12 h-12 rounded-full bg-white border-2 border-gray-200 flex items-center justify-center text-xl shadow-sm">
                      {channel.icon || "📢"}
                    </div>
                                      </div>

                  <div className="flex flex-col items-end gap-2">
                    {subscribed && (
                      <Badge className="bg-gray-500 text-white text-xs px-2 py-0.5">
                        已订阅
                      </Badge>
                    )}
                    {!channel.isActive && (
                      <Badge variant="outline" className="text-xs text-gray-400 border-gray-200">
                        已停用
                      </Badge>
                    )}
                  </div>
                </div>

                {/* Channel Info */}
                <div className="mb-4">
                  <h3 className="font-semibold text-gray-900 text-base mb-1">{channel.name}</h3>
                  <p className="text-sm text-gray-400 line-clamp-2 leading-relaxed">
                    {channel.description || "暂无描述"}
                  </p>
                </div>

                {/* Stats row */}
                <div className="flex items-center gap-4 mb-4 text-xs text-gray-300">
                  <div className="flex items-center gap-1">
                    <Users className="w-3.5 h-3.5" />
                    <span>{channel.subscriberCount || 0} 订阅</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    <span>
                      {channel.latestMessageAt
                        ? new Date(channel.latestMessageAt).toLocaleString("zh-CN", {
                            month: "2-digit",
                            day: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                          })
                        : "暂无更新"}
                    </span>
                  </div>
                </div>

                {/* Price & Action */}
                <div className="flex items-center justify-between pt-3 border-t border-gray-100">
                  <div className="flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-gray-400" />
                    <span className="text-sm font-medium text-gray-700">
                      {channel.monthlyCost} <span className="font-normal text-gray-300">积分/月</span>
                    </span>
                  </div>
                </div>

                <Button
                  onClick={() => handleSubscribe(channel.id, channel.monthlyCost)}
                  disabled={
                    subscribing === channel.id || !channel.isActive
                  }
                  className={`w-full mt-3 h-9 text-sm font-medium gap-1.5 ${
                    subscribed
                      ? "bg-gray-500 hover:bg-gray-800 text-white shadow-sm"
                      : "bg-gray-900 hover:bg-gray-800 text-white shadow-sm"
                  }`}
                  variant="default"
                >
                  {subscribed ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      已订阅
                    </>
                  ) : subscribing === channel.id ? (
                    "订阅中..."
                  ) : userPoints < channel.monthlyCost ? (
                    "积分不足"
                  ) : (
                    <>
                      立即订阅
                      <ArrowRight className="w-3.5 h-3.5" />
                    </>
                  )}
                </Button>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
