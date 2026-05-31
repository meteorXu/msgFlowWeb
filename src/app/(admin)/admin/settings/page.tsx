"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Settings, RefreshCw, Info, Play, Loader2, Square, MessageSquare, AlertCircle, CheckCircle, Clock } from "lucide-react";

interface ChannelSyncDetail {
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  latestMessageTime: string | null;
  lastSyncedTime: string | null;
  messageCount: number;
}

interface RunningLog {
  id: string;
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  startedAt: string;
}

interface RecentLog {
  id: string;
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  status: string;
  messageCount: number;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

interface SyncStatus {
  lastSyncTime: string | null;
  isRunning: boolean;
  syncEnabled: boolean;
  syncFrequencyMinutes: number;
  isDaemonRunning: boolean;
  daemonWorkers: number;
  manualWorkers: number;
  channels: ChannelSyncDetail[];
  runningLogs: RunningLog[];
  recentLogs: RecentLog[];
}

export default function AdminSettingsPage() {
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    lastSyncTime: null,
    isRunning: false,
    syncEnabled: true,
    syncFrequencyMinutes: 30,
    isDaemonRunning: false,
    daemonWorkers: 1,
    manualWorkers: 1,
    channels: [],
    runningLogs: [],
    recentLogs: [],
  });
  const [syncFrequency, setSyncFrequency] = useState("30");
  const [daemonWorkers, setDaemonWorkers] = useState("1");
  const [manualWorkers, setManualWorkers] = useState("1");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    loadData();
  }, []);

  // Poll for sync updates when sync is running
  useEffect(() => {
    if (syncStatus.runningLogs.length === 0 && !syncStatus.isRunning) {
      return;
    }

    const interval = setInterval(() => {
      loadData();
    }, 3000);

    return () => clearInterval(interval);
  }, [syncStatus.runningLogs.length, syncStatus.isRunning]);

  async function loadData() {
    try {
      const res = await fetch("/api/admin/sync");
      if (res.ok) {
        const data = await res.json();
        // Only update syncStatus (used for running logs/status), not input fields
        setSyncStatus((prev) => ({
          ...prev,
          lastSyncTime: data.lastSyncTime,
          isRunning: data.isRunning,
          syncEnabled: data.syncEnabled,
          isDaemonRunning: data.isDaemonRunning,
          channels: data.channels,
          runningLogs: data.runningLogs,
          recentLogs: data.recentLogs,
        }));
      }
    } catch (error) {
      console.error("获取数据失败:", error);
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveSettings() {
    console.log("Saving daemonWorkers:", daemonWorkers, "manualWorkers:", manualWorkers);
    setSaving(true);
    try {
      const res = await fetch("/api/admin/sync", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          syncFrequencyMinutes: parseInt(syncFrequency),
          syncEnabled: syncStatus.syncEnabled,
          daemonWorkers: parseInt(daemonWorkers),
          manualWorkers: parseInt(manualWorkers),
        }),
      });
      console.log("PUT response status:", res.status);
      if (res.ok) {
        const data = await res.json();
        console.log("PUT response data:", data);
        toast.success("设置已保存");
      } else {
        const data = await res.json();
        console.error("PUT error:", data);
        toast.error("保存失败");
      }
    } catch (e) {
      console.error("Save error:", e);
      toast.error("发生错误");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleSyncEnabled() {
    const newEnabled = !syncStatus.syncEnabled;
    setSyncStatus((prev) => ({ ...prev, syncEnabled: newEnabled }));

    try {
      await fetch("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: "sync_enabled",
          value: String(newEnabled),
        }),
      });
    } catch (error) {
      console.error("更新失败:", error);
      setSyncStatus((prev) => ({ ...prev, syncEnabled: !newEnabled }));
    }
  }

  async function handleSyncNow() {
    setSyncing(true);
    try {
      const res = await fetch("/api/admin/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (res.ok) {
        const data = await res.json();
        toast.success("同步已启动");
        setSyncStatus((prev) => ({ ...prev, lastSyncTime: data.lastSyncTime }));
        // Reload to get updated channel sync details
        loadData();
      } else {
        const data = await res.json();
        toast.error(data.error || "启动失败");
      }
    } catch {
      toast.error("发生错误");
    } finally {
      setTimeout(() => setSyncing(false), 3000);
    }
  }

  async function handleCancelSync() {
    try {
      const res = await fetch("/api/admin/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel-sync" }),
      });
      const data = await res.json();
      console.log("Cancel sync response:", res.status, data);
      if (res.ok) {
        toast.success(data.message || "同步已取消");
        setSyncStatus((prev) => ({ ...prev, isRunning: false }));
        setSyncing(false);
      } else {
        toast.error(data.error || data.message || "取消失败");
      }
    } catch (error) {
      console.error("Cancel sync error:", error);
      toast.error("发生错误");
    }
  }

  async function handleStartDaemon() {
    try {
      const res = await fetch("/api/admin/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start-daemon" }),
      });
      if (res.ok) {
        const data = await res.json();
        toast.success(`自动同步已启动 (PID: ${data.pid})`);
        setSyncStatus((prev) => ({ ...prev, isDaemonRunning: true }));
      } else {
        const data = await res.json();
        toast.error(data.error || "启动失败");
      }
    } catch {
      toast.error("发生错误");
    }
  }

  async function handleStopDaemon() {
    try {
      const res = await fetch("/api/admin/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stop-daemon" }),
      });
      if (res.ok) {
        toast.success("自动同步已停止");
        setSyncStatus((prev) => ({ ...prev, isDaemonRunning: false }));
      } else {
        toast.error("停止失败");
      }
    } catch {
      toast.error("发生错误");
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
          <div className="w-12 h-12 bg-purple-100 rounded-xl flex items-center justify-center">
            <Settings className="w-6 h-6 text-purple-600" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">系统设置</h1>
            <p className="text-sm text-gray-500">配置系统参数</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={syncStatus.syncEnabled ? "default" : "secondary"} className="px-3 py-1.5">
            {syncStatus.syncEnabled ? "同步已开启" : "同步已关闭"}
          </Badge>
          {syncStatus.isDaemonRunning && (
            <Badge variant="default" className="bg-green-600 px-3 py-1.5">
              自动同步运行中
            </Badge>
          )}
        </div>
      </div>

      {/* Manual Sync Card */}
      <Card className="p-6">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
            <RefreshCw className="w-5 h-5 text-blue-600" />
          </div>
          <div>
            <h2 className="font-medium text-gray-900">手动同步</h2>
            <p className="text-sm text-gray-500">立即从飞书拉取最新消息</p>
          </div>
        </div>

        <div className="bg-gray-50 rounded-lg p-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm text-gray-500">上次同步</p>
              <p className="font-medium text-gray-900 mt-1">
                {syncStatus.lastSyncTime
                  ? new Date(syncStatus.lastSyncTime).toLocaleString("zh-CN")
                  : "从未同步"}
              </p>
            </div>
            <div className="flex items-center gap-4">
              <div className="w-24">
                <Label htmlFor="manual_workers" className="text-xs">并行数</Label>
                <Input
                  id="manual_workers"
                  type="number"
                  min="1"
                  max="10"
                  value={manualWorkers}
                  onChange={(e) => setManualWorkers(e.target.value)}
                  className="mt-1"
                />
              </div>
              <div className="flex items-center gap-2">
                <Button
                  onClick={handleSyncNow}
                  disabled={syncing || syncStatus.isRunning}
                  className="gap-2"
                >
                  {syncing || syncStatus.isRunning ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Play className="w-4 h-4" />
                  )}
                  {syncing || syncStatus.isRunning ? "同步中..." : "立即同步"}
                </Button>
                {(syncing || syncStatus.isRunning) && (
                  <Button
                    onClick={handleCancelSync}
                    variant="destructive"
                    size="sm"
                    className="gap-2"
                  >
                    <Square className="w-4 h-4" />
                    取消
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      </Card>

      {/* Auto Sync Card */}
      <Card className="p-6">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 bg-emerald-100 rounded-lg flex items-center justify-center">
            <RefreshCw className="w-5 h-5 text-emerald-600" />
          </div>
          <div>
            <h2 className="font-medium text-gray-900">自动同步</h2>
            <p className="text-sm text-gray-500">持续从飞书拉取消息（需要保持后台运行）</p>
          </div>
        </div>

        <div className="space-y-6">
          {/* Daemon Control */}
          <div className="flex items-start gap-4">
            <div className="flex-1">
              <Label>自动同步进程</Label>
              <p className="text-sm text-gray-500 mt-1">
                {syncStatus.isDaemonRunning
                  ? "自动同步进程正在运行"
                  : "自动同步进程未运行"}
              </p>
            </div>
            <div className="flex items-center justify-center w-[120px]">
              {syncStatus.isDaemonRunning ? (
                <Button
                  onClick={handleStopDaemon}
                  variant="destructive"
                  className="w-full gap-2"
                >
                  <Square className="w-4 h-4" />
                  停止
                </Button>
              ) : (
                <Button
                  onClick={handleStartDaemon}
                  className="w-full gap-2 bg-emerald-600 hover:bg-emerald-700"
                >
                  <Play className="w-4 h-4" />
                  启动
                </Button>
              )}
            </div>
          </div>

          {/* Sync Frequency */}
          <div className="flex items-center gap-4">
            <div className="flex-1 h-20">
              <Label htmlFor="sync_frequency">同步间隔 (秒)</Label>
              <Input
                id="sync_frequency"
                type="number"
                min="10"
                max="3600"
                value={syncFrequency}
                onChange={(e) => setSyncFrequency(e.target.value)}
                className="mt-2"
              />
              <p className="text-xs text-gray-500 mt-1">范围: 10-3600 秒</p>
            </div>
            <div className="flex-1 h-20">
              <Label htmlFor="daemon_workers">自动同步并行数</Label>
              <Input
                id="daemon_workers"
                type="number"
                min="1"
                max="10"
                value={daemonWorkers}
                onChange={(e) => setDaemonWorkers(e.target.value)}
                className="mt-2"
              />
              <p className="text-xs text-gray-500 mt-1">范围: 1-10 个频道</p>
            </div>
            <div className="w-[120px]">
              <Button
                onClick={handleSaveSettings}
                disabled={saving}
                className="w-full"
              >
                保存设置
              </Button>
            </div>
          </div>

          {/* Sync Toggle */}
          <div className="flex items-start gap-4">
            <div className="flex-1">
              <Label>自动同步开关</Label>
              <p className="text-sm text-gray-500 mt-1">
                开启后自动同步进程会持续运行
              </p>
            </div>
            <div className="flex items-center justify-center w-[120px]">
              <Button
                onClick={handleToggleSyncEnabled}
                variant={syncStatus.syncEnabled ? "default" : "outline"}
                className="w-full"
              >
                {syncStatus.syncEnabled ? "已开启" : "已关闭"}
              </Button>
            </div>
          </div>
        </div>
      </Card>

      {/* Channel Sync Details Card */}
      <Card className="p-6">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
            <MessageSquare className="w-5 h-5 text-blue-600" />
          </div>
          <div>
            <h2 className="font-medium text-gray-900">频道同步详情</h2>
            <p className="text-sm text-gray-500">各频道消息同步情况</p>
          </div>
        </div>

        {syncStatus.channels.length === 0 ? (
          <div className="text-center py-8 text-gray-500">
            暂无频道数据
          </div>
        ) : (
          <div className="space-y-2">
            {syncStatus.channels.map((channel) => {
              const isRunning = syncStatus.runningLogs.some(
                (log) => log.channelId === channel.channelId
              );
              const recentLog = syncStatus.recentLogs.find(
                (log) => log.channelId === channel.channelId
              );

              return (
                <div
                  key={channel.channelId}
                  className="flex items-center justify-between p-3 bg-gray-50 rounded-lg"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 bg-gray-200 rounded-lg flex items-center justify-center text-lg">
                      {channel.channelIcon || "📢"}
                    </div>
                    <div>
                      <span className="font-medium text-gray-900">{channel.channelName}</span>
                      {isRunning && (
                        <span className="ml-2 text-xs text-blue-600 flex items-center gap-1">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          同步中
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-4 text-sm">
                    <span className="text-gray-500">
                      消息: {channel.messageCount}
                    </span>
                    <span className="text-gray-500">
                      最新: {channel.latestMessageTime
                        ? new Date(channel.latestMessageTime).toLocaleString("zh-CN")
                        : "无消息"}
                    </span>
                    <span className="text-gray-500">
                      同步至: {channel.lastSyncedTime
                        ? new Date(channel.lastSyncedTime).toLocaleString("zh-CN")
                        : "未同步"}
                    </span>
                    {recentLog && (
                      <span className={`flex items-center gap-1 ${
                        recentLog.status === "error" ? "text-red-600" :
                        recentLog.status === "success" ? "text-green-600" : "text-gray-400"
                      }`}>
                        {recentLog.status === "error" && <AlertCircle className="w-3 h-3" />}
                        {recentLog.status === "success" && <CheckCircle className="w-3 h-3" />}
                        {recentLog.status === "running" && <Clock className="w-3 h-3" />}
                        {recentLog.status === "error" ? "失败" :
                         recentLog.status === "success" ? "成功" : "进行中"}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Sync Logs Card */}
      {(syncStatus.runningLogs.length > 0 || syncStatus.recentLogs.length > 0) && (
        <Card className="p-6">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-10 h-10 bg-orange-100 rounded-lg flex items-center justify-center">
              <Clock className="w-5 h-5 text-orange-600" />
            </div>
            <div>
              <h2 className="font-medium text-gray-900">同步日志</h2>
              <p className="text-sm text-gray-500">同步执行记录和错误信息</p>
            </div>
          </div>

          <div className="space-y-2">
            {syncStatus.runningLogs.length === 0 && syncStatus.recentLogs.length === 0 && (
              <div className="text-center py-8 text-gray-500">
                暂无同步日志
              </div>
            )}

            {syncStatus.runningLogs.map((log) => (
              <div
                key={log.id}
                className="flex items-center justify-between p-3 bg-blue-50 rounded-lg"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 bg-blue-100 rounded-lg flex items-center justify-center text-lg">
                    {log.channelIcon || "📢"}
                  </div>
                  <div>
                    <span className="font-medium text-gray-900">{log.channelName}</span>
                    <span className="ml-2 text-xs text-blue-600 flex items-center gap-1">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      同步中...
                    </span>
                  </div>
                </div>
                <span className="text-xs text-gray-400">
                  开始于 {new Date(log.startedAt).toLocaleString("zh-CN")}
                </span>
              </div>
            ))}

            {syncStatus.recentLogs.filter(log => log.status !== "running").slice(0, 10).map((log) => (
              <div
                key={log.id}
                className={`flex items-center justify-between p-3 rounded-lg ${
                  log.status === "error" ? "bg-red-50" : "bg-green-50"
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center text-lg ${
                    log.status === "error" ? "bg-red-100" : "bg-green-100"
                  }`}>
                    {log.channelIcon || "📢"}
                  </div>
                  <div>
                    <span className="font-medium text-gray-900">{log.channelName}</span>
                    <span className={`ml-2 text-xs flex items-center gap-1 ${
                      log.status === "error" ? "text-red-600" : "text-green-600"
                    }`}>
                      {log.status === "error" ? <AlertCircle className="w-3 h-3" /> : <CheckCircle className="w-3 h-3" />}
                      {log.status === "error" ? "失败" : "成功"}
                      {log.messageCount > 0 && ` (${log.messageCount}条消息)`}
                    </span>
                  </div>
                </div>
                <div className="text-right text-xs">
                  {log.finishedAt && (
                    <p className="text-gray-500">
                      完成于 {new Date(log.finishedAt).toLocaleString("zh-CN")}
                    </p>
                  )}
                  {log.status === "error" && log.errorMessage && (
                    <p className="text-red-600 mt-1 max-w-xs truncate" title={log.errorMessage}>
                      {log.errorMessage}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* About Card */}
      <Card className="p-6 bg-blue-50 border-blue-200">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center flex-shrink-0">
            <Info className="w-5 h-5 text-blue-600" />
          </div>
          <div>
            <h2 className="font-medium text-blue-800 mb-1">关于</h2>
            <p className="text-sm text-blue-700">
              msgFlowWeb v0.1.0 - 飞书频道订阅平台
            </p>
            <p className="text-sm mt-2 text-blue-600">
              <strong>手动同步：</strong>点击「立即同步」一次性从飞书拉取消息。
            </p>
            <p className="text-sm mt-1 text-blue-600">
              <strong>自动同步：</strong>启动后会在后台持续运行，按设定间隔自动拉取消息。停止前请确保不再需要。
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
}