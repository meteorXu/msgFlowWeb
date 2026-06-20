"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/**
 * 通用"保存为图片"按钮(分享卡片引擎的导出原语)。
 * 把任意 DOM 节点(by id)导出成 PNG 下载,供小红书等分享。
 */
interface SaveImageButtonProps {
  targetId: string;
  filename: string;
  label?: string;
  className?: string;
}

export default function SaveImageButton({ targetId, filename, label = "保存图片", className }: SaveImageButtonProps) {
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (saving) return;
    const target = document.getElementById(targetId);
    if (!target) {
      toast.error("未找到可保存的内容");
      return;
    }
    setSaving(true);
    try {
      const { toPng } = await import("html-to-image");
      const dataUrl = await toPng(target, {
        cacheBust: true,
        pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        backgroundColor: "#ffffff",
      });
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = filename;
      a.click();
      toast.success("已生成图片,去分享吧");
    } catch (error) {
      console.error("image export failed:", error);
      toast.error("生成图片失败,请稍后重试");
    } finally {
      setSaving(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handleSave}
      disabled={saving}
      className={cn(
        "inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md text-sm font-medium",
        "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-60",
        "transition-colors shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-500/30",
        className,
      )}
    >
      {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
      {saving ? "生成中" : label}
    </button>
  );
}
