"use client";

import { useState } from "react";
import { Copy, Check } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

interface CopyButtonProps {
  text: string;
  label?: string;
  className?: string;
}

/**
 * 一键复制到剪贴板(用于 WeChat 群发)。
 * 复制成功后 toast 提示。
 */
export default function CopyButton({ text, label = "复制", className }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success("已复制到剪贴板,可粘贴到微信", { duration: 2000 });
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      // 兜底:document.execCommand("copy") 老路径
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        setCopied(true);
        toast.success("已复制到剪贴板", { duration: 2000 });
        setTimeout(() => setCopied(false), 2000);
      } catch (err) {
        toast.error("复制失败,请手动选中");
      } finally {
        document.body.removeChild(ta);
      }
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={cn(
        "inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md text-sm font-medium",
        "bg-sky-700 text-white hover:bg-sky-800 active:bg-sky-900",
        "transition-colors shadow-sm",
        "focus:outline-none focus:ring-2 focus:ring-sky-500/30",
        className,
      )}
    >
      {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
      {copied ? "已复制" : label}
    </button>
  );
}
