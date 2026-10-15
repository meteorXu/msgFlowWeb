"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const TODAY = new Date();
const ISSUE_DATE = TODAY.toLocaleDateString("zh-CN", {
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "long",
});

export default function AdminSettingsPage() {
  const [now, setNow] = useState(() => new Date());
  const [fetchInterval, setFetchInterval] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/settings");
      if (res.ok) {
        const settings = await res.json();
        setFetchInterval(settings.fetch_interval_seconds || "300");
      }
    } catch (error) {
      console.error("Failed to load settings:", error);
    } finally {
      setLoading(false);
    }
  };

  const saveSettings = async () => {
    const interval = parseInt(fetchInterval);
    if (isNaN(interval) || interval < 10) {
      setMessage("错误：间隔必须至少为 10 秒");
      return;
    }

    setSaving(true);
    setMessage("");

    try {
      const res = await fetch("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: "fetch_interval_seconds",
          value: interval.toString(),
        }),
      });

      if (res.ok) {
        setMessage(`✓ 已保存：每 ${interval} 秒拉取一次消息`);
        setTimeout(() => setMessage(""), 3000);
      } else {
        setMessage("保存失败");
      }
    } catch (error) {
      console.error("Failed to save:", error);
      setMessage("保存失败");
    } finally {
      setSaving(false);
    }
  };

  const clockTime = now.toLocaleTimeString("zh-CN", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  return (
    <div className="w-full bg-paper text-ink">
      <header className="border-b-2 border-ink pb-4 mb-6">
        <div className="flex items-baseline gap-2 mb-2">
          <span className="font-display italic text-ft-red text-lg font-black leading-none">§</span>
          <h1 className="font-serif-cn text-3xl md:text-4xl font-black tracking-tight leading-none">
            系统设置
          </h1>
        </div>
        <p className="font-serif-cn text-sm text-ink-mute mt-2">系统参数</p>
      </header>

      <section className="mb-10 grid grid-cols-1 md:grid-cols-3 border-y border-ink divide-y md:divide-y-0 md:divide-x divide-ink">
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">
            System · Edition
          </p>
          <p className="font-display text-3xl md:text-4xl font-black leading-none">
            海鲸 · Whale <span className="text-ink-mute">v0.1</span>
          </p>
          <p className="font-serif-cn text-xs text-ink-mute mt-2">飞书频道订阅平台</p>
        </div>
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">
            Server · Date
          </p>
          <p className="font-mono text-2xl md:text-3xl font-bold leading-none tabular-nums">{clockTime}</p>
          <p className="font-serif-cn text-xs text-ink-mute mt-2">{ISSUE_DATE}</p>
        </div>
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2">
            Mode · 同步策略
          </p>
          <p className="font-display text-3xl md:text-4xl font-black leading-none text-ink-mute">
            Dynamic
          </p>
          <p className="font-serif-cn text-xs text-ink-mute mt-2">动态间隔拉取</p>
        </div>
      </section>

      <div className="flex items-baseline justify-between mb-4">
        <h2 className="font-serif-cn text-2xl md:text-3xl font-bold">
          可配置项 · Settings
        </h2>
      </div>

      <div className="border border-ink p-6">
        <div className="space-y-6">
          <div className="space-y-3">
            <Label htmlFor="fetchInterval" className="font-serif-cn text-lg font-bold">
              消息拉取间隔（秒）
            </Label>
            <p className="font-serif-cn text-sm text-ink-mute">
              设置系统自动拉取飞书消息的时间间隔，最小 10 秒
            </p>
            <div className="flex gap-3 items-start">
              <Input
                id="fetchInterval"
                type="number"
                min="10"
                value={fetchInterval}
                onChange={(e) => setFetchInterval(e.target.value)}
                disabled={loading || saving}
                className="max-w-xs"
              />
              <Button
                onClick={saveSettings}
                disabled={loading || saving}
                className="bg-ink text-paper hover:bg-ink/90"
              >
                {saving ? "保存中..." : "保存"}
              </Button>
            </div>
            {message && (
              <p className={`font-serif-cn text-sm ${message.startsWith("✓") ? "text-green-700" : "text-red-700"}`}>
                {message}
              </p>
            )}
          </div>
        </div>
      </div>

      <footer className="mt-12 pt-4 border-t border-ink flex items-baseline justify-between">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
          © 编辑部 · Settings
        </p>
        <p className="font-display italic text-xs text-ink-mute">
          Configure your workflow.
        </p>
      </footer>
    </div>
  );
}
