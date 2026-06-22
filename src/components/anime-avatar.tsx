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
  void: string;
  nebulaA: string;
  nebulaB: string;
  neon: string;
  neon2: string;
  hairA: string;
  hairB: string;
  hairHot: string;
  faceA: string;
  faceB: string;
  iris: string;
  suitA: string;
  suitB: string;
}

const FEMALE_USERS = new Set(["qzbest", "misan1993", "susan", "js11"]);

const sizeClass: Record<AnimeAvatarSize, string> = {
  sm: "h-9 w-9",
  md: "h-10 w-10",
  lg: "h-12 w-12",
};

const femalePalettes: AvatarPalette[] = [
  {
    void: "#090014",
    nebulaA: "#ff4fd8",
    nebulaB: "#38bdf8",
    neon: "#22d3ee",
    neon2: "#f472b6",
    hairA: "#f0abfc",
    hairB: "#7c3aed",
    hairHot: "#ffffff",
    faceA: "#ffe3f4",
    faceB: "#f8b4d9",
    iris: "#67e8f9",
    suitA: "#28104d",
    suitB: "#030712",
  },
  {
    void: "#020617",
    nebulaA: "#a3e635",
    nebulaB: "#e879f9",
    neon: "#facc15",
    neon2: "#2dd4bf",
    hairA: "#fef08a",
    hairB: "#ec4899",
    hairHot: "#cffafe",
    faceA: "#ffe9d6",
    faceB: "#f9a8d4",
    iris: "#a3e635",
    suitA: "#3b0764",
    suitB: "#111827",
  },
  {
    void: "#06111f",
    nebulaA: "#06b6d4",
    nebulaB: "#c084fc",
    neon: "#60a5fa",
    neon2: "#fb7185",
    hairA: "#7dd3fc",
    hairB: "#0f172a",
    hairHot: "#f0abfc",
    faceA: "#e0f2fe",
    faceB: "#fbcfe8",
    iris: "#c084fc",
    suitA: "#0f172a",
    suitB: "#164e63",
  },
];

const malePalettes: AvatarPalette[] = [
  {
    void: "#020617",
    nebulaA: "#22d3ee",
    nebulaB: "#4f46e5",
    neon: "#38bdf8",
    neon2: "#22c55e",
    hairA: "#dbeafe",
    hairB: "#0f172a",
    hairHot: "#67e8f9",
    faceA: "#dbeafe",
    faceB: "#94a3b8",
    iris: "#38bdf8",
    suitA: "#020617",
    suitB: "#0c4a6e",
  },
  {
    void: "#0f0718",
    nebulaA: "#f97316",
    nebulaB: "#818cf8",
    neon: "#f59e0b",
    neon2: "#60a5fa",
    hairA: "#fde68a",
    hairB: "#1f2937",
    hairHot: "#ffffff",
    faceA: "#f1d0b7",
    faceB: "#9ca3af",
    iris: "#f59e0b",
    suitA: "#111827",
    suitB: "#312e81",
  },
  {
    void: "#001512",
    nebulaA: "#34d399",
    nebulaB: "#06b6d4",
    neon: "#2dd4bf",
    neon2: "#a3e635",
    hairA: "#bbf7d0",
    hairB: "#022c22",
    hairHot: "#ccfbf1",
    faceA: "#d1fae5",
    faceB: "#64748b",
    iris: "#34d399",
    suitA: "#031b18",
    suitB: "#064e3b",
  },
  {
    void: "#09090b",
    nebulaA: "#ef4444",
    nebulaB: "#38bdf8",
    neon: "#ef4444",
    neon2: "#22d3ee",
    hairA: "#cbd5e1",
    hairB: "#111827",
    hairHot: "#fca5a5",
    faceA: "#e5e7eb",
    faceB: "#94a3b8",
    iris: "#ef4444",
    suitA: "#111827",
    suitB: "#450a0a",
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
  return FEMALE_USERS.has(normalizeIdentity(seed)) ? "female" : "male";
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
  const flip = hash % 2 === 0;
  const faceTilt = flip ? 1 : -1;
  const accessory = hash % 3;

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 overflow-hidden rounded-full bg-black shadow-[0_10px_28px_rgba(2,6,23,0.32)] ring-1 ring-white/80",
        "after:absolute after:inset-0 after:rounded-full after:ring-1 after:ring-inset after:ring-cyan-200/35",
        vip && "ring-2 ring-emerald-300 shadow-[0_0_0_1px_rgba(16,185,129,0.55),0_0_28px_rgba(45,212,191,0.36)]",
        sizeClass[size],
        className,
      )}
      aria-hidden="true"
    >
      <svg viewBox="0 0 128 128" className="h-full w-full">
        <defs>
          <radialGradient id={`${id}-bg`} cx="36" cy="20" r="102" gradientUnits="userSpaceOnUse">
            <stop stopColor={palette.nebulaA} />
            <stop offset="0.32" stopColor={palette.nebulaB} />
            <stop offset="0.72" stopColor={palette.void} />
            <stop offset="1" stopColor="#000000" />
          </radialGradient>
          <linearGradient id={`${id}-hair`} x1="24" y1="18" x2="100" y2="96" gradientUnits="userSpaceOnUse">
            <stop stopColor={palette.hairHot} />
            <stop offset="0.25" stopColor={palette.hairA} />
            <stop offset="1" stopColor={palette.hairB} />
          </linearGradient>
          <linearGradient id={`${id}-face`} x1="41" y1="34" x2="84" y2="88" gradientUnits="userSpaceOnUse">
            <stop stopColor={palette.faceA} />
            <stop offset="1" stopColor={palette.faceB} />
          </linearGradient>
          <linearGradient id={`${id}-suit`} x1="28" y1="83" x2="100" y2="127" gradientUnits="userSpaceOnUse">
            <stop stopColor={palette.suitA} />
            <stop offset="1" stopColor={palette.suitB} />
          </linearGradient>
          <linearGradient id={`${id}-neon`} x1="23" y1="37" x2="105" y2="92" gradientUnits="userSpaceOnUse">
            <stop stopColor={palette.neon} />
            <stop offset="1" stopColor={palette.neon2} />
          </linearGradient>
          <filter id={`${id}-glow`} x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="2.8" result="blur" />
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
          <path d="M8 36h29M91 25h27M11 96h24M96 102h25" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" opacity="0.34" />
          <path d="M16 20l22 16-22 16M112 75 92 88l20 13" fill="none" stroke={`url(#${id}-neon)`} strokeWidth="2" opacity="0.34" />
          <circle cx="64" cy="58" r="47" fill="none" stroke={palette.neon} strokeWidth="1.2" opacity="0.44" />
          <circle cx="64" cy="58" r="33" fill="none" stroke="#ffffff" strokeWidth="0.8" strokeDasharray="4 7" opacity="0.5" />
          <path d="M39 17h50l7 9-8 7H40l-8-7 7-9Z" fill="#020617" opacity="0.58" />
          <path d="M45 25h38" stroke={`url(#${id}-neon)`} strokeWidth="2.4" strokeLinecap="round" filter={`url(#${id}-glow)`} />

          {gender === "female" ? (
            <>
              <path d="M25 53c-13 7-17 25-8 39 9 13 25 11 32-4 4-13-7-31-24-35Z" fill={`url(#${id}-hair)`} opacity="0.92" />
              <path d="M103 53c13 7 17 25 8 39-9 13-25 11-32-4-4-13 7-31 24-35Z" fill={`url(#${id}-hair)`} opacity="0.92" />
              <path d="M21 62c-10 21-2 43 15 54-8-17-5-35 9-52l-24-2ZM107 62c10 21 2 43-15 54 8-17 5-35-9-52l24-2Z" fill={palette.hairB} opacity="0.95" />
              <path d="M31 50c8-26 23-39 45-38 21 1 35 15 38 39-12-10-27-17-44-17-17 0-30 5-39 16Z" fill={`url(#${id}-hair)`} />
              <path d="M38 53c7-19 22-29 46-28 12 1 22 5 30 12-16-1-30 3-42 11-9 6-20 8-34 5Z" fill={`url(#${id}-hair)`} />
              <path d="M33 50c-4 2-8 9-10 16 8-4 15-9 20-17l-10 1ZM95 50c4 2 8 9 10 16-8-4-15-9-20-17l10 1Z" fill={palette.hairHot} opacity="0.85" />
              <circle cx="31" cy="52" r="6" fill={`url(#${id}-neon)`} filter={`url(#${id}-glow)`} />
              <circle cx="97" cy="52" r="6" fill={`url(#${id}-neon)`} filter={`url(#${id}-glow)`} />
            </>
          ) : (
            <>
              <path d="M26 56c3-28 20-45 43-45 22 0 36 14 39 40-12-11-26-17-43-17-16 0-29 7-39 22Z" fill={`url(#${id}-hair)`} />
              <path
                d={flip
                  ? "M29 59c13-27 31-40 58-38 10 1 18 5 24 12-17-4-30 0-42 10-10 8-23 13-40 16Z"
                  : "M99 59C86 32 68 19 41 21c-10 1-18 5-24 12 17-4 30 0 42 10 10 8 23 13 40 16Z"}
                fill={`url(#${id}-hair)`}
              />
              <path d="M35 34c15-12 35-15 57-7" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" opacity="0.2" />
              <path d="M25 57c-4 10-4 19 1 29 3-10 8-18 16-26l-17-3ZM103 57c4 10 4 19-1 29-3-10-8-18-16-26l17-3Z" fill={palette.hairB} />
            </>
          )}

          <path
            d={gender === "female"
              ? "M37 55c2-18 13-29 27-29s25 11 27 29c1 18-9 36-27 36S36 73 37 55Z"
              : "M38 55c3-18 13-29 26-29s24 11 27 29c2 16-9 36-27 39-18-3-28-23-26-39Z"}
            fill={`url(#${id}-face)`}
            opacity="0.98"
          />
          <path d={`M64 28c${faceTilt * 10} 8 ${faceTilt * 20} 14 ${faceTilt * 28} 16-8-15-21-23-28-16Z`} fill="#ffffff" opacity="0.16" />
          <path d="M40 55c-5-1-8 3-7 9 1 6 5 9 9 6M88 55c5-1 8 3 7 9-1 6-5 9-9 6" fill={`url(#${id}-face)`} opacity="0.9" />

          <path d="M28 113c5-23 19-36 36-36s31 13 36 36v16H28v-16Z" fill={`url(#${id}-suit)`} />
          <path d="M43 91h42l8 20-29 12-29-12 8-20Z" fill="#020617" opacity="0.72" />
          <path d="M47 94l17 13 17-13M64 107v18" stroke={`url(#${id}-neon)`} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" filter={`url(#${id}-glow)`} />
          <path d="M33 118h62" stroke={palette.neon2} strokeWidth="2" opacity="0.8" />

          {gender === "female" ? (
            <>
              <path d="M43 58c5-5 13-5 18-1M67 57c5-4 13-4 18 1" fill="none" stroke={palette.hairB} strokeWidth="2.5" strokeLinecap="round" />
              <ellipse cx="52" cy="66" rx="6.4" ry="8.2" fill="#020617" />
              <ellipse cx="76" cy="66" rx="6.4" ry="8.2" fill="#020617" />
              <ellipse cx="52" cy="66" rx="4.2" ry="5.8" fill={palette.iris} filter={`url(#${id}-glow)`} />
              <ellipse cx="76" cy="66" rx="4.2" ry="5.8" fill={palette.iris} filter={`url(#${id}-glow)`} />
              <circle cx="54" cy="62" r="1.9" fill="#ffffff" />
              <circle cx="78" cy="62" r="1.9" fill="#ffffff" />
              <path d="M52 82c7 5 17 5 24 0" fill="none" stroke="#fb7185" strokeWidth="2.6" strokeLinecap="round" />
              <path d="M39 75h16M73 75h16" stroke={palette.neon2} strokeWidth="1.4" strokeLinecap="round" opacity="0.52" />
            </>
          ) : (
            <>
              <path d="M42 58c6-5 14-6 20-2M68 56c7-3 15-2 20 3" fill="none" stroke={palette.hairB} strokeWidth="3" strokeLinecap="round" />
              <path d="M46 66c5-4 11-4 16 0M70 66c5-4 11-4 16 0" fill="none" stroke="#020617" strokeWidth="3.2" strokeLinecap="round" />
              <circle cx="55" cy="64" r="2.5" fill={palette.iris} filter={`url(#${id}-glow)`} />
              <circle cx="79" cy="64" r="2.5" fill={palette.iris} filter={`url(#${id}-glow)`} />
              <path d="M54 82c6 3 14 3 20 0" fill="none" stroke="#7f1d1d" strokeWidth="2.2" strokeLinecap="round" opacity="0.8" />
              <path d="M40 73h20M68 73h20" stroke={palette.neon} strokeWidth="1.5" strokeLinecap="round" opacity="0.34" />
            </>
          )}

          <path d="M61 69c-1 4-3 8-5 10 4 2 10 2 14 0-2-2-4-6-5-10" fill="none" stroke="#0f172a" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" opacity="0.42" />
          <path d="M34 43h12l3 6-8 4-9-4 2-6ZM94 43H82l-3 6 8 4 9-4-2-6Z" fill={`url(#${id}-neon)`} opacity="0.72" filter={`url(#${id}-glow)`} />
          <path d="M24 81c9 8 17 12 27 13M104 81c-9 8-17 12-27 13" stroke="#ffffff" strokeWidth="1" opacity="0.28" />

          {accessory === 0 && (
            <path d="M31 31h14l7 8-7 8H31l-7-8 7-8ZM83 31h14l7 8-7 8H83l-7-8 7-8Z" fill="none" stroke={palette.neon2} strokeWidth="2" opacity="0.68" />
          )}
          {accessory === 1 && (
            <path d="M23 70c7-7 15-9 24-6M105 70c-7-7-15-9-24-6" stroke={`url(#${id}-neon)`} strokeWidth="3" strokeLinecap="round" filter={`url(#${id}-glow)`} />
          )}
          {accessory === 2 && (
            <path d="M52 23h24l4 7-16 8-16-8 4-7Z" fill="#020617" stroke={palette.neon} strokeWidth="2" filter={`url(#${id}-glow)`} />
          )}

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
