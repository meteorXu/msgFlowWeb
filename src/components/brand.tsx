import Link from "next/link";
import { cn } from "@/lib/utils";

interface BrandProps {
  href?: string;
  size?: "sm" | "md" | "lg" | "xl";
  showSlogan?: boolean;
  className?: string;
  variant?: "light" | "dark";
}

const SIZES = {
  sm: { logo: "w-7 h-7",  cn: "text-base",  slogan: "text-[10px]" },
  md: { logo: "w-9 h-9",  cn: "text-xl",    slogan: "text-xs" },
  lg: { logo: "w-12 h-12", cn: "text-3xl",   slogan: "text-sm" },
  xl: { logo: "w-20 h-20", cn: "text-6xl",   slogan: "text-base" },
} as const;

export function Brand({ href = "/", size = "md", showSlogan = false, className, variant = "light" }: BrandProps) {
  const s = SIZES[size];
  const word = (
    <span className="flex items-baseline gap-1.5">
      <span className={cn("font-serif-cn font-black tracking-tight leading-none", s.cn, variant === "dark" ? "text-paper" : "text-ink")}>
        海鲸
      </span>
      <span className="font-display italic font-black leading-none text-sky-700 text-[0.65em] -translate-y-px">
        Whale
      </span>
    </span>
  );

  const logo = (
    <div className={cn(s.logo, "relative flex-shrink-0", className)}>
      <img src="/logo-whale.svg" alt="海鲸" className="w-full h-full" />
    </div>
  );

  const inner = (
    <div className="flex items-center gap-2.5">
      {logo}
      {word}
    </div>
  );

  return (
    <div className="flex flex-col gap-1">
      {href ? <Link href={href} className="inline-flex">{inner}</Link> : inner}
      {showSlogan && (
        <p className={cn("font-serif-cn leading-tight ml-0.5", s.slogan, variant === "dark" ? "text-paper/60" : "text-ink-mute")}>
          与顶级私募同频 · Same Channel as Top Quants
        </p>
      )}
    </div>
  );
}
