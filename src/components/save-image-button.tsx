"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

interface SaveImageButtonProps {
  targetId: string;
  filename: string;
  label?: string;
  className?: string;
}

let fontEmbedCssPromise: Promise<string | undefined> | null = null;

function isWechatBrowser() {
  return /micromessenger/i.test(window.navigator.userAgent || "");
}

function isMobileBrowser() {
  return /android|iphone|ipad|ipod|mobile/i.test(window.navigator.userAgent || "");
}

async function downloadBlob(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = filename;
    a.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}

async function getCachedFontEmbedCSS(
  getFontEmbedCSS: (node: HTMLElement, options?: { preferredFontFormat?: string }) => Promise<string>,
  target: HTMLElement,
) {
  if (!fontEmbedCssPromise) {
    fontEmbedCssPromise = getFontEmbedCSS(target, { preferredFontFormat: "woff2" })
      .then((css) => css || undefined)
      .catch((error) => {
        console.error("font embed css build failed:", error);
        fontEmbedCssPromise = null;
        return undefined;
      });
  }

  return fontEmbedCssPromise;
}

export default function SaveImageButton({
  targetId,
  filename,
  label = "保存图片",
  className,
}: SaveImageButtonProps) {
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
      const { getFontEmbedCSS, toBlob } = await import("html-to-image");
      const fontEmbedCSS = await getCachedFontEmbedCSS(getFontEmbedCSS, target);
      const blob = await toBlob(target, {
        cacheBust: true,
        pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        backgroundColor: "#ffffff",
        preferredFontFormat: "woff2",
        fontEmbedCSS,
      });
      if (!blob) throw new Error("image_blob_empty");

      const canTryNativeShare =
        isMobileBrowser() &&
        !isWechatBrowser() &&
        typeof navigator !== "undefined" &&
        typeof navigator.share === "function";

      if (canTryNativeShare) {
        const file = new File([blob], filename, { type: "image/png" });
        const canShareFiles =
          typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] });

        if (canShareFiles) {
          try {
            await navigator.share({ files: [file], title: filename });
            toast.success("已打开系统分享");
            return;
          } catch (error) {
            const shareError = error as Error & { name?: string };
            if (shareError?.name === "AbortError") return;
            console.error("native share failed, fallback to download:", error);
          }
        }
      }

      await downloadBlob(blob, filename);
      toast.success("已生成图片，去分享吧");
    } catch (error) {
      console.error("image export failed:", error);
      toast.error("生成图片失败，请稍后重试");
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
