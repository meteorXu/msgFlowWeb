"use client";

import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type ChannelNameSearchVariant = "default" | "editorial";

/**
 * 频道名搜索框 —— 三处频道列表共用。
 *
 * 变体说明:
 *   - default:圆角 + 中性语义令牌(border-input / ring)。用在 slate/sky 那一套
 *     (zhibojian 侧栏、/channels),和这两个页面的既有风格一致。
 *   - editorial:方角 + ink 边框(rounded-none border-ink/20)。用在 /admin/channels,
 *     和该页其余表单控件完全一致(见 admin/channels/page.tsx 里其它 Input 的 className)。
 *
 * 两种变体都基于 @/components/ui/input —— 它的令牌(--input/--ring/--muted-foreground)
 * 是中性灰,因此同一套组件能同时适配站内两套配色体系。
 */
export function ChannelNameSearch({
  value,
  onChange,
  placeholder = "搜索频道名称",
  variant = "default",
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  variant?: ChannelNameSearchVariant;
  className?: string;
}) {
  const editorial = variant === "editorial";

  return (
    <div className={cn("relative", className)}>
      <Search
        aria-hidden
        className={cn(
          "pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2",
          editorial ? "text-ink-mute" : "text-muted-foreground",
        )}
      />
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        autoComplete="off"
        className={cn(
          "h-9 pl-8 pr-7 text-sm",
          editorial && "rounded-none border-ink/20 focus-visible:border-ink",
        )}
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="清空搜索"
          className={cn(
            "absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 transition-colors",
            editorial
              ? "text-ink-mute hover:bg-paper-tint hover:text-ink"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <X className="h-3 w-3" />
        </button>
      ) : null}
    </div>
  );
}
