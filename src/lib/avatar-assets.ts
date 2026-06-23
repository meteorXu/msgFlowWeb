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

type UserAvatarAsset = (typeof USER_AVATAR_ASSETS)[number];

// Manual assignments for existing users. Keys are normalized before lookup.
export const USER_AVATAR_OVERRIDES: Record<string, UserAvatarAsset> = {
  cmq6u8h3y0005lh7xrodmj6qg: "/avatars/firefly-mech_001.jpg",
  cmq6uve9w0001a4uv723yg8eg: "/avatars/firefly-mech_002.jpg",
  cmq7bx7lx000liqo4vrt556dy: "/avatars/bronya-avatar_003.jpg",
  cmq7c4xwp00034sqxg4fs0xwp: "/avatars/firefly-mech_003.jpg",
  cmq7cp40a00954sqxal276jgt: "/avatars/firefly-mech_004.jpg",
  cmq7cppbi009b4sqxvxomglxp: "/avatars/firefly-mech_005.jpg",
  cmq8rtcbc00lhd858pg3itz7t: "/avatars/himeko-avatar_002.jpg",
  cmq8txke900zfd858xp97wbyv: "/avatars/firefly-mech-v1_001.jpg",
  cmqafwtir02lbfi3qkdc0ta8q: "/avatars/robin-avatar_002.jpg",
  cmqhvwlrk05547lj5s1q3i3zs: "/avatars/firefly-mech-v1_002.jpg",
  cmqp2n6vb06h3eq5yylxcspn3: "/avatars/kafka-avatar_004.jpg",
};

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

export function isUserAvatarAsset(value: unknown): value is UserAvatarAsset {
  return typeof value === "string" && USER_AVATAR_ASSETS.includes(value as UserAvatarAsset);
}

export function getUserAvatarThumbSrc(avatarPath: string): string {
  return avatarPath.replace("/avatars/", "/avatars/thumbs/");
}

function findAvatarOverride(keys: Array<string | null | undefined>): UserAvatarAsset | null {
  for (const key of keys) {
    const avatar = USER_AVATAR_OVERRIDES[normalizeSeed(key)];
    if (avatar) {
      return avatar;
    }
  }
  return null;
}

export function getUserAvatarSrc(
  seed?: string | null,
  genderSeed?: string | null,
  lookupKeys: Array<string | null | undefined> = [],
  avatarPath?: string | null,
): string {
  if (isUserAvatarAsset(avatarPath)) {
    return avatarPath;
  }

  const override = findAvatarOverride([...lookupKeys, seed, genderSeed]);
  if (override) {
    return override;
  }

  const stableSeed = `${normalizeSeed(seed)}:${normalizeSeed(genderSeed)}`;
  return USER_AVATAR_ASSETS[hashSeed(stableSeed) % USER_AVATAR_ASSETS.length];
}
