const ADMIN_TOKEN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface AdminTokenPayload {
  adminId: string;
  iat: number;
}

function getSecret(): string {
  const dedicated = process.env.ADMIN_AUTH_SECRET?.trim();
  const fallback = process.env.NEXTAUTH_SECRET?.trim();
  // 专用密钥优先。未配置专用密钥时，从 NEXTAUTH_SECRET 派生一把「域分离」的
  // admin 签名密钥（加前缀），避免同一把密钥既能签用户 session 又能签 admin token。
  const secret = dedicated || (fallback ? `admin:${fallback}` : "");
  if (!secret || secret.length < 32) {
    throw new Error("ADMIN_AUTH_SECRET or NEXTAUTH_SECRET must be at least 32 characters");
  }
  return secret;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function base64UrlDecodeBuffer(value: string): ArrayBuffer {
  const bytes = base64UrlDecode(value);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function getHmacKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(getSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function createAdminToken(adminId: string): Promise<string> {
  const payload: AdminTokenPayload = { adminId, iat: Date.now() };
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const payloadPart = base64UrlEncode(payloadBytes);
  const key = await getHmacKey();
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadPart));
  return `${payloadPart}.${base64UrlEncode(new Uint8Array(signature))}`;
}

export async function verifyAdminTokenValue(token: string | undefined | null): Promise<string | null> {
  if (!token) return null;
  const [payloadPart, signaturePart] = token.split(".");
  if (!payloadPart || !signaturePart) return null;

  try {
    const key = await getHmacKey();
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlDecodeBuffer(signaturePart),
      new TextEncoder().encode(payloadPart),
    );
    if (!valid) return null;

    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadPart))) as Partial<AdminTokenPayload>;
    if (typeof payload.adminId !== "string" || typeof payload.iat !== "number") return null;
    if (Date.now() - payload.iat > ADMIN_TOKEN_MAX_AGE_MS) return null;
    return payload.adminId;
  } catch {
    return null;
  }
}
