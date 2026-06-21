import { cn } from "@/lib/utils";

type AnimeAvatarSize = "sm" | "md" | "lg";

interface AnimeAvatarProps {
  seed?: string | null;
  vip?: boolean;
  size?: AnimeAvatarSize;
  className?: string;
}

const sizeClass: Record<AnimeAvatarSize, string> = {
  sm: "h-9 w-9",
  md: "h-10 w-10",
  lg: "h-12 w-12",
};

const variants = [
  { bg1: "#dbeafe", bg2: "#fce7f3", hair: "#334155", hair2: "#64748b", eye: "#0f766e", accent: "#38bdf8" },
  { bg1: "#fef3c7", bg2: "#fee2e2", hair: "#7c2d12", hair2: "#ea580c", eye: "#7c3aed", accent: "#f59e0b" },
  { bg1: "#dcfce7", bg2: "#e0f2fe", hair: "#14532d", hair2: "#16a34a", eye: "#0369a1", accent: "#22c55e" },
  { bg1: "#ede9fe", bg2: "#fae8ff", hair: "#581c87", hair2: "#a855f7", eye: "#be123c", accent: "#d946ef" },
  { bg1: "#cffafe", bg2: "#f0f9ff", hair: "#164e63", hair2: "#0891b2", eye: "#4338ca", accent: "#06b6d4" },
  { bg1: "#ffe4e6", bg2: "#fff7ed", hair: "#881337", hair2: "#f43f5e", eye: "#b45309", accent: "#fb7185" },
];

function hashSeed(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash;
}

export function AnimeAvatar({ seed = "msgflow", vip = false, size = "md", className }: AnimeAvatarProps) {
  const hash = hashSeed(seed || "msgflow");
  const variant = variants[hash % variants.length];
  const id = `anime-avatar-${hash.toString(36)}`;
  const flip = hash % 2 === 0 ? 1 : -1;

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 overflow-hidden rounded-full ring-1 ring-black/5",
        vip && "ring-2 ring-emerald-400/70",
        sizeClass[size],
        className,
      )}
      aria-hidden="true"
    >
      <svg viewBox="0 0 96 96" className="h-full w-full">
        <defs>
          <linearGradient id={`${id}-bg`} x1="16" y1="8" x2="84" y2="90" gradientUnits="userSpaceOnUse">
            <stop stopColor={variant.bg1} />
            <stop offset="1" stopColor={variant.bg2} />
          </linearGradient>
          <linearGradient id={`${id}-hair`} x1="22" y1="12" x2="74" y2="70" gradientUnits="userSpaceOnUse">
            <stop stopColor={variant.hair} />
            <stop offset="1" stopColor={variant.hair2} />
          </linearGradient>
        </defs>
        <rect width="96" height="96" rx="48" fill={`url(#${id}-bg)`} />
        <circle cx="78" cy="20" r="7" fill={variant.accent} opacity="0.85" />
        <circle cx="20" cy="76" r="10" fill="#ffffff" opacity="0.45" />
        <path
          d="M21 45c1-22 13-34 29-34 17 0 28 11 29 33-7-10-16-15-29-15-12 0-22 5-29 16Z"
          fill={`url(#${id}-hair)`}
        />
        <path
          d="M28 42c5-15 16-22 31-21 7 1 13 4 17 10-6-3-12-4-19-2-9 2-18 7-29 13Z"
          fill="#ffffff"
          opacity="0.18"
        />
        <ellipse cx="48" cy="52" rx="25" ry="27" fill="#ffe7d6" />
        <path
          d="M23 48c7-12 18-19 33-21 9-1 16 1 22 6-2-8-10-17-23-20-20-4-34 8-35 28 0 4 1 6 3 7Z"
          fill={`url(#${id}-hair)`}
        />
        <path
          d={flip > 0
            ? "M39 27c-3 11-10 19-21 23 7-18 18-30 32-35-1 4-4 8-11 12Z"
            : "M58 27c3 11 10 19 21 23-7-18-18-30-32-35 1 4 4 8 11 12Z"}
          fill={`url(#${id}-hair)`}
        />
        <path d="M34 53c3-3 7-3 10 0" fill="none" stroke={variant.eye} strokeWidth="4" strokeLinecap="round" />
        <path d="M53 53c3-3 7-3 10 0" fill="none" stroke={variant.eye} strokeWidth="4" strokeLinecap="round" />
        <path d="M44 65c4 3 8 3 12 0" fill="none" stroke="#fb7185" strokeWidth="3" strokeLinecap="round" />
        <path d="M31 34c8-7 21-11 34-6" fill="none" stroke={variant.accent} strokeWidth="3" strokeLinecap="round" opacity="0.75" />
        {vip && <path d="M70 68l4 7 8 1-6 5 2 8-8-4-7 4 1-8-6-5 8-1 4-7Z" fill="#34d399" stroke="#ffffff" strokeWidth="2" />}
      </svg>
    </span>
  );
}
