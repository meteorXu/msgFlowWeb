import { cn } from "@/lib/utils";

type AnimeAvatarSize = "sm" | "md" | "lg";
type AvatarGender = "female" | "male";

interface AnimeAvatarProps {
  seed?: string | null;
  genderSeed?: string | null;
  vip?: boolean;
  size?: AnimeAvatarSize;
  className?: string;
}

interface AvatarPalette {
  bgA: string;
  bgB: string;
  halo: string;
  hairA: string;
  hairB: string;
  hairGlow: string;
  eye: string;
  skin: string;
  blush: string;
  suitA: string;
  suitB: string;
  accent: string;
  accent2: string;
}

const FEMALE_USERS = new Set(["qzbest", "misan1993", "susan", "js11"]);

const sizeClass: Record<AnimeAvatarSize, string> = {
  sm: "h-9 w-9",
  md: "h-10 w-10",
  lg: "h-12 w-12",
};

const femalePalettes: AvatarPalette[] = [
  {
    bgA: "#fff1f8",
    bgB: "#dbeafe",
    halo: "#f0abfc",
    hairA: "#1e1b4b",
    hairB: "#8b5cf6",
    hairGlow: "#f0abfc",
    eye: "#06b6d4",
    skin: "#ffe2cf",
    blush: "#fb7185",
    suitA: "#312e81",
    suitB: "#0f172a",
    accent: "#22d3ee",
    accent2: "#f472b6",
  },
  {
    bgA: "#fdf2f8",
    bgB: "#cffafe",
    halo: "#67e8f9",
    hairA: "#3b0764",
    hairB: "#ec4899",
    hairGlow: "#f9a8d4",
    eye: "#a3e635",
    skin: "#ffdec7",
    blush: "#f97316",
    suitA: "#581c87",
    suitB: "#111827",
    accent: "#facc15",
    accent2: "#38bdf8",
  },
  {
    bgA: "#ecfeff",
    bgB: "#f5d0fe",
    halo: "#60a5fa",
    hairA: "#083344",
    hairB: "#0ea5e9",
    hairGlow: "#7dd3fc",
    eye: "#c084fc",
    skin: "#ffe4d6",
    blush: "#fb7185",
    suitA: "#164e63",
    suitB: "#020617",
    accent: "#e879f9",
    accent2: "#2dd4bf",
  },
];

const malePalettes: AvatarPalette[] = [
  {
    bgA: "#e0f2fe",
    bgB: "#dcfce7",
    halo: "#22d3ee",
    hairA: "#020617",
    hairB: "#0f766e",
    hairGlow: "#5eead4",
    eye: "#38bdf8",
    skin: "#f6d6bd",
    blush: "#fb923c",
    suitA: "#0f172a",
    suitB: "#0c4a6e",
    accent: "#22c55e",
    accent2: "#38bdf8",
  },
  {
    bgA: "#eef2ff",
    bgB: "#fef3c7",
    halo: "#818cf8",
    hairA: "#111827",
    hairB: "#4f46e5",
    hairGlow: "#a5b4fc",
    eye: "#f59e0b",
    skin: "#f3c9aa",
    blush: "#f87171",
    suitA: "#1e1b4b",
    suitB: "#111827",
    accent: "#f97316",
    accent2: "#60a5fa",
  },
  {
    bgA: "#f0fdf4",
    bgB: "#cffafe",
    halo: "#34d399",
    hairA: "#022c22",
    hairB: "#15803d",
    hairGlow: "#86efac",
    eye: "#0ea5e9",
    skin: "#f8d7bd",
    blush: "#fb7185",
    suitA: "#052e16",
    suitB: "#082f49",
    accent: "#14b8a6",
    accent2: "#a3e635",
  },
  {
    bgA: "#f8fafc",
    bgB: "#dbeafe",
    halo: "#94a3b8",
    hairA: "#172554",
    hairB: "#334155",
    hairGlow: "#93c5fd",
    eye: "#2563eb",
    skin: "#f1c7ac",
    blush: "#fb923c",
    suitA: "#0f172a",
    suitB: "#1e3a8a",
    accent: "#eab308",
    accent2: "#22d3ee",
  },
];

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function normalizeIdentity(seed: string): string {
  const base = seed.trim().toLowerCase();
  const beforeAt = base.split("@")[0] || base;
  return beforeAt.replace(/^@/, "");
}

function genderForSeed(seed: string): AvatarGender {
  const identity = normalizeIdentity(seed);
  return FEMALE_USERS.has(identity) ? "female" : "male";
}

function pickPalette(gender: AvatarGender, hash: number): AvatarPalette {
  const pool = gender === "female" ? femalePalettes : malePalettes;
  return pool[hash % pool.length];
}

export function AnimeAvatar({ seed = "msgflow", genderSeed, vip = false, size = "md", className }: AnimeAvatarProps) {
  const identity = seed || "msgflow";
  const hash = hashSeed(identity);
  const gender = genderForSeed(genderSeed || identity);
  const palette = pickPalette(gender, hash);
  const id = `anime-avatar-${hash.toString(36)}`;
  const hairFlip = hash % 2 === 0;
  const visor = hash % 3 === 0;
  const starSide = hash % 2 === 0 ? 73 : 23;

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 overflow-hidden rounded-full bg-slate-950 shadow-[0_8px_24px_rgba(15,23,42,0.20)] ring-1 ring-white/80",
        "after:absolute after:inset-0 after:rounded-full after:ring-1 after:ring-inset after:ring-black/10",
        vip && "ring-2 ring-emerald-300 shadow-[0_0_0_1px_rgba(16,185,129,0.45),0_10px_28px_rgba(16,185,129,0.28)]",
        sizeClass[size],
        className,
      )}
      aria-hidden="true"
    >
      <svg viewBox="0 0 128 128" className="h-full w-full">
        <defs>
          <radialGradient id={`${id}-bg`} cx="36" cy="24" r="110" gradientUnits="userSpaceOnUse">
            <stop stopColor={palette.bgA} />
            <stop offset="0.48" stopColor={palette.bgB} />
            <stop offset="1" stopColor="#020617" />
          </radialGradient>
          <linearGradient id={`${id}-hair`} x1="26" y1="12" x2="98" y2="90" gradientUnits="userSpaceOnUse">
            <stop stopColor={palette.hairGlow} />
            <stop offset="0.26" stopColor={palette.hairB} />
            <stop offset="1" stopColor={palette.hairA} />
          </linearGradient>
          <linearGradient id={`${id}-suit`} x1="34" y1="84" x2="94" y2="124" gradientUnits="userSpaceOnUse">
            <stop stopColor={palette.suitA} />
            <stop offset="1" stopColor={palette.suitB} />
          </linearGradient>
          <linearGradient id={`${id}-glass`} x1="30" y1="53" x2="98" y2="63" gradientUnits="userSpaceOnUse">
            <stop stopColor={palette.accent} stopOpacity="0.92" />
            <stop offset="1" stopColor={palette.accent2} stopOpacity="0.7" />
          </linearGradient>
          <filter id={`${id}-glow`} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="2.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <clipPath id={`${id}-clip`}>
            <circle cx="64" cy="64" r="64" />
          </clipPath>
        </defs>

        <g clipPath={`url(#${id}-clip)`}>
          <rect width="128" height="128" fill={`url(#${id}-bg)`} />
          <circle cx="64" cy="54" r="47" fill="none" stroke={palette.halo} strokeWidth="1.5" opacity="0.52" />
          <circle cx="64" cy="54" r="37" fill="none" stroke="#ffffff" strokeWidth="0.8" opacity="0.42" />
          <path d="M7 36h24M97 28h20M13 96h18M96 100h24" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" opacity="0.5" />
          <path d="M15 55l12-7 8 7-12 7-8-7ZM92 44l9-5 6 5-9 5-6-5Z" fill={palette.accent} opacity="0.2" />
          <circle cx={starSide} cy="19" r="3.5" fill={palette.accent2} filter={`url(#${id}-glow)`} />
          <circle cx={starSide + (hairFlip ? 12 : -12)} cy="28" r="1.7" fill="#ffffff" opacity="0.8" />

          <path d="M29 113c4-20 18-31 35-31s31 11 35 31v15H29v-15Z" fill={`url(#${id}-suit)`} />
          <path d="M43 94l12 19 9-16 9 16 12-19c-13-7-29-7-42 0Z" fill="#ffffff" opacity="0.9" />
          <path d="M46 100l9 15 9-18 9 18 9-15" fill="none" stroke={palette.accent} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M29 121h70" stroke={palette.accent2} strokeWidth="2" opacity="0.9" />

          <ellipse cx="64" cy="61" rx="31" ry="35" fill={palette.skin} />
          <path d="M36 61c-5-2-7 3-6 8 1 7 7 9 10 5M92 61c5-2 7 3 6 8-1 7-7 9-10 5" fill={palette.skin} />

          {gender === "female" ? (
            <>
              <path
                d="M23 59c-1-27 16-47 42-48 24-1 42 15 43 43-6-10-14-17-25-21-13-5-29-4-45 4-6 3-11 10-15 22Z"
                fill={`url(#${id}-hair)`}
              />
              <path
                d={hairFlip
                  ? "M27 67c5-21 17-36 39-44 15-5 31-2 40 7-12-2-22 1-32 7-11 7-25 14-47 30Z"
                  : "M101 67C96 46 84 31 62 23c-15-5-31-2-40 7 12-2 22 1 32 7 11 7 25 14 47 30Z"}
                fill={`url(#${id}-hair)`}
              />
              <path d="M31 66c-2 19 0 34 8 48-17-10-25-31-17-54l9 6ZM97 66c2 19 0 34-8 48 17-10 25-31 17-54l-9 6Z" fill={palette.hairA} />
              <path d="M39 35c13-11 31-16 50-8" fill="none" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" opacity="0.22" />
            </>
          ) : (
            <>
              <path
                d="M27 55c1-26 17-43 39-43 22 0 36 16 38 43-9-11-20-17-35-18-17-1-30 5-42 18Z"
                fill={`url(#${id}-hair)`}
              />
              <path
                d={hairFlip
                  ? "M28 57c10-24 27-36 52-35 10 1 18 5 24 12-12-4-24-3-35 2-12 5-24 12-41 21Z"
                  : "M100 57C90 33 73 21 48 22c-10 1-18 5-24 12 12-4 24-3 35 2 12 5 24 12 41 21Z"}
                fill={`url(#${id}-hair)`}
              />
              <path d="M38 29c12-8 27-10 43-5" fill="none" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" opacity="0.18" />
            </>
          )}

          <path d="M39 53c5-4 12-4 17-1M72 52c5-3 12-3 17 1" fill="none" stroke={palette.hairA} strokeWidth="3.2" strokeLinecap="round" opacity="0.9" />
          <ellipse cx="48" cy="62" rx="4.2" ry="6" fill={palette.eye} />
          <ellipse cx="80" cy="62" rx="4.2" ry="6" fill={palette.eye} />
          <circle cx="49.5" cy="59.5" r="1.6" fill="#ffffff" />
          <circle cx="81.5" cy="59.5" r="1.6" fill="#ffffff" />
          <path d="M60 66c-1 4-2 7-4 9 3 2 7 2 10 0" fill="none" stroke="#d08a73" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity="0.65" />
          <path d="M53 82c7 5 16 5 23 0" fill="none" stroke="#be5670" strokeWidth="2.6" strokeLinecap="round" />
          <ellipse cx="39" cy="73" rx="6" ry="3.2" fill={palette.blush} opacity="0.34" />
          <ellipse cx="89" cy="73" rx="6" ry="3.2" fill={palette.blush} opacity="0.34" />

          {visor && (
            <path
              d="M34 59c9-8 21-9 30-3 9-6 21-5 30 3-1 4-5 8-12 9-7 1-13-2-18-7-5 5-11 8-18 7-7-1-11-5-12-9Z"
              fill={`url(#${id}-glass)`}
              opacity="0.28"
            />
          )}

          <path d="M30 86c9 18 22 27 34 27s25-9 34-27" fill="none" stroke="#ffffff" strokeWidth="1.2" opacity="0.24" />
          <path d="M21 119c11-10 23-15 36-16M107 119c-11-10-23-15-36-16" stroke={palette.accent} strokeWidth="2" strokeLinecap="round" opacity="0.72" />

          {vip && (
            <g filter={`url(#${id}-glow)`}>
              <path d="M101 82l4 7 8 1-6 5 2 8-8-4-7 4 1-8-6-5 8-1 4-7Z" fill="#34d399" />
              <path d="M101 82l4 7 8 1-6 5 2 8-8-4-7 4 1-8-6-5 8-1 4-7Z" fill="none" stroke="#ffffff" strokeWidth="1.5" />
            </g>
          )}
        </g>
      </svg>
    </span>
  );
}
