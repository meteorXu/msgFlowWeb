import Image from "next/image";
import { getUserAvatarSrc } from "@/lib/avatar-assets";
import { cn } from "@/lib/utils";

type AnimeAvatarSize = "sm" | "md" | "lg";

interface AnimeAvatarProps {
  seed?: string | null;
  genderSeed?: string | null;
  lookupKeys?: Array<string | null | undefined>;
  avatarPath?: string | null;
  vip?: boolean;
  size?: AnimeAvatarSize;
  className?: string;
}

const sizeClass: Record<AnimeAvatarSize, string> = {
  sm: "h-9 w-9",
  md: "h-10 w-10",
  lg: "h-12 w-12",
};

const imageSizes: Record<AnimeAvatarSize, string> = {
  sm: "36px",
  md: "40px",
  lg: "48px",
};

export function AnimeAvatar({
  seed = "msgflow",
  genderSeed,
  lookupKeys = [],
  avatarPath,
  vip = false,
  size = "md",
  className,
}: AnimeAvatarProps) {
  const src = getUserAvatarSrc(seed, genderSeed, lookupKeys, avatarPath);

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 overflow-hidden rounded-full bg-slate-950 shadow-[0_10px_28px_rgba(2,6,23,0.32)] ring-1 ring-white/80",
        "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-cyan-200/45",
        vip && "ring-2 ring-emerald-300 shadow-[0_0_0_1px_rgba(16,185,129,0.55),0_0_28px_rgba(45,212,191,0.36)]",
        sizeClass[size],
        className,
      )}
      aria-hidden="true"
    >
      <Image
        src={src}
        alt=""
        fill
        sizes={imageSizes[size]}
        quality={72}
        draggable={false}
        className="scale-[1.03] select-none object-cover object-center"
      />
      <span className="pointer-events-none absolute inset-0 rounded-[inherit] bg-[radial-gradient(circle_at_28%_18%,rgba(255,255,255,0.48),transparent_24%),linear-gradient(135deg,rgba(34,211,238,0.18),transparent_42%,rgba(244,114,182,0.16))] mix-blend-screen" />
      {vip && (
        <span className="pointer-events-none absolute bottom-0.5 right-0.5 h-2.5 w-2.5 rounded-full border border-white/90 bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.85)]" />
      )}
    </span>
  );
}
