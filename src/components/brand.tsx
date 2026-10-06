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
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" className="w-full h-full">
        <defs>
          <linearGradient id="whale-body" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0c4a6e"/>
            <stop offset="55%" stopColor="#082f49"/>
            <stop offset="100%" stopColor="#020617"/>
          </linearGradient>
          <linearGradient id="spout" x1="50%" y1="100%" x2="50%" y2="0%">
            <stop offset="0%" stopColor="#0c4a6e" stopOpacity="0.9"/>
            <stop offset="100%" stopColor="#0c4a6e" stopOpacity="0"/>
          </linearGradient>
        </defs>
        <g stroke="url(#spout)" strokeWidth="2.5" strokeLinecap="round" fill="none">
          <path d="M40 6 Q38 14 40 18"/>
          <path d="M44 4 Q44 12 44 18" strokeOpacity="0.7"/>
          <path d="M36 8 Q34 16 36 20" strokeOpacity="0.5"/>
        </g>
        <path
          d="M4 44 C 8 30, 22 24, 36 28 C 44 30, 50 34, 56 32 L 60 36 L 56 38 C 50 40, 44 44, 36 46 C 22 50, 10 50, 6 50 Z"
          fill="url(#whale-body)"
        />
        <path d="M60 36 L 62 30 L 56 34 Z M60 36 L 56 42 L 62 40 Z" fill="url(#whale-body)"/>
        <circle cx="14" cy="38" r="1.3" fill="#fef3c7"/>
        <path
          d="M2 56 Q 12 54, 22 56 T 42 56 T 62 56"
          stroke="#0c4a6e"
          strokeWidth="1.2"
          strokeLinecap="round"
          fill="none"
          opacity="0.45"
        />
      </svg>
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
          盘前策略 · 机构研究 · 交易情报
        </p>
      )}
    </div>
  );
}
