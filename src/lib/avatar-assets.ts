export const USER_AVATAR_ASSETS = [
  "/avatars/bronya-avatar_002.jpg",
  "/avatars/bronya-avatar_003.jpg",
  "/avatars/bronya-avatar_004.jpg",
  "/avatars/bronya-avatar_005.jpg",
  "/avatars/firefly-avatar_001.jpg",
  "/avatars/firefly-avatar_002.jpg",
  "/avatars/firefly-avatar_003.jpg",
  "/avatars/firefly-avatar_004.jpg",
  "/avatars/firefly-avatar_005.jpg",
  "/avatars/firefly-mech-v1_001.jpg",
  "/avatars/firefly-mech-v1_002.jpg",
  "/avatars/firefly-mech-v1_003.jpg",
  "/avatars/firefly-mech-v1_004.jpg",
  "/avatars/firefly-mech-v1_005.jpg",
  "/avatars/firefly-mech_001.jpg",
  "/avatars/firefly-mech_002.jpg",
  "/avatars/firefly-mech_003.jpg",
  "/avatars/firefly-mech_004.jpg",
  "/avatars/firefly-mech_005.jpg",
  "/avatars/herta-avatar_001.jpg",
  "/avatars/herta-avatar_004.jpg",
  "/avatars/himeko-avatar_001.jpg",
  "/avatars/himeko-avatar_002.jpg",
  "/avatars/himeko-avatar_003.jpg",
  "/avatars/kafka-avatar_004.jpg",
  "/avatars/kafka-avatar_005.jpg",
  "/avatars/march7th-avatar_001.jpg",
  "/avatars/march7th-avatar_002.jpg",
  "/avatars/march7th-avatar_003.jpg",
  "/avatars/march7th-avatar_004.jpg",
  "/avatars/march7th-avatar_005.jpg",
  "/avatars/otome-avatar_001.jpg",
  "/avatars/otome-avatar_005.jpg",
  "/avatars/robin-avatar_001.jpg",
  "/avatars/robin-avatar_002.jpg",
  "/avatars/robin-avatar_003.jpg",
  "/avatars/robin-avatar_004.jpg",
  "/avatars/robin-avatar_005.jpg",
  "/avatars/silverwolf-avatar_002.jpg",
  "/avatars/silverwolf-avatar_003.jpg",
] as const;

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function normalizeSeed(seed?: string | null): string {
  return (seed || "msgflow").trim().toLowerCase() || "msgflow";
}

export function getUserAvatarSrc(seed?: string | null, genderSeed?: string | null): string {
  const stableSeed = `${normalizeSeed(seed)}:${normalizeSeed(genderSeed)}`;
  return USER_AVATAR_ASSETS[hashSeed(stableSeed) % USER_AVATAR_ASSETS.length];
}
