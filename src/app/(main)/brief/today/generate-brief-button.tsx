"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export default function GenerateBriefButton({
  hasBrief,
}: {
  hasBrief: boolean;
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
      toast.success("已生成盘前早知道");
      router.refresh();
    } catch {
      toast.error("生成失败，请稍后重试");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        onClick={handleGenerate}
        disabled={loading}
        className="gap-2"
      >
        {loading ? (
          <RefreshCw className="h-4 w-4 animate-spin" />
        ) : (
          <Sparkles className="h-4 w-4" />
        )}
        {loading ? "生成中" : hasBrief ? "重新生成" : "手动生成"}
      </Button>
      <p className="text-[11px] text-muted-foreground">
        限时免费，数据窗截止点击时刻
      </p>
    </div>
  );
}
