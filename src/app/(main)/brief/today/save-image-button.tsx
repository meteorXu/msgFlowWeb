"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

interface SaveImageButtonProps {
  targetId: string;
  filename: string;
  className?: string;
}

export default function SaveImageButton({ targetId, filename, className }: SaveImageButtonProps) {
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (saving) return;

    const target = document.getElementById(targetId);
    if (!target) {
      toast.error("未找到可保存的简报内容");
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
      toast.success("已生成简报图片");
    } catch (error) {
      console.error("brief image export failed:", error);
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
        "border border-ink/20 bg-white text-ink hover:bg-paper-tint disabled:opacity-60",
        "transition-colors shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-500/30",
        className,
      )}
    >
      {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
      {saving ? "生成中" : "保存图片"}
    </button>
  );
}
