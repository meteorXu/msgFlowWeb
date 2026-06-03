"use client";

import { useState } from "react";
import { Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

interface CopyLinkButtonProps {
  link: string;
  label?: string;
  copiedLabel?: string;
  toastMessage?: string;
  variant?: "default" | "outline" | "secondary" | "ghost";
  size?: "default" | "sm" | "lg" | "icon";
  className?: string;
}

export function CopyLinkButton({
  link,
  label = "复制链接",
  copiedLabel = "已复制",
  toastMessage,
  variant = "outline",
  size = "default",
  className,
}: CopyLinkButtonProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast.success(toastMessage ?? `${label}成功`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("复制失败，请手动选中复制");
    }
  }

  return (
    <Button
      variant={variant}
      size={size}
      onClick={handleCopy}
      className={className}
      aria-live="polite"
    >
      {copied ? (
        <>
          <Check className="w-4 h-4 mr-2 text-emerald-600" />
          {copiedLabel}
        </>
      ) : (
        <>
          <Copy className="w-4 h-4 mr-2" />
          {label}
        </>
      )}
    </Button>
  );
}
