"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export default function GenerateBriefButton({
  hasBrief,
  compact = false,
  className,
}: {
  hasBrief: boolean;
  compact?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function handleGenerate() {
    setLoading(true);
    try {
      const res = await fetch("/api/brief/today/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "生成失败");
        return;
      }
      toast.success(hasBrief ? "盘前简报已刷新" : "盘前简报已生成");
      router.refresh();
    } catch {
      toast.error("生成失败，请稍后重试");
    } finally {
      setLoading(false);
    }
  }

  const label = loading ? "生成中" : hasBrief ? "刷新简报" : "生成简报";

  return (
    <div className={cn("flex flex-col gap-1", compact ? "items-start" : "items-end")}>
      <Button
        type="button"
        onClick={handleGenerate}
        disabled={loading}
        className={cn(
          "gap-2 bg-gray-950 text-white hover:bg-gray-800",
          compact && "h-9 px-3.5",
          className,
        )}
      >
        {loading ? (
          <RefreshCw className="h-4 w-4 animate-spin" />
        ) : (
          <Sparkles className="h-4 w-4" />
        )}
        {label}
      </Button>
      {!compact && (
        <p className="text-[11px] text-muted-foreground">
          限时免费，数据窗口截止点击时刻
        </p>
      )}
    </div>
  );
}
