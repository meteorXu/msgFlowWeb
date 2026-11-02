import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

function readBearerToken(req: NextRequest): string | null {
  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice("Bearer ".length);
  return token || null;
}

export function bearerTokensEqual(expected: string, received: string | null): boolean {
  if (!received) return false;
  const expectedBuffer = Buffer.from(expected);
  const receivedBuffer = Buffer.from(received);
  return expectedBuffer.length === receivedBuffer.length
    && timingSafeEqual(expectedBuffer, receivedBuffer);
}

export function requireBearerSecret(req: NextRequest, envName: string): NextResponse | null {
  const expected = process.env[envName];
  if (!expected) {
    return NextResponse.json(
      { error: `${envName} is not configured` },
      { status: 503 },
    );
  }

  if (!bearerTokensEqual(expected, readBearerToken(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return null;
}

export function requireAnyBearerSecret(req: NextRequest, envNames: string[]): NextResponse | null {
  const configured = envNames
    .map((name) => ({ name, value: process.env[name] }))
    .filter((item): item is { name: string; value: string } => Boolean(item.value));
  if (configured.length === 0) {
    return NextResponse.json(
      { error: `${envNames.join("/")} is not configured` },
      { status: 503 },
    );
  }

  const received = readBearerToken(req);
  if (!configured.some((item) => bearerTokensEqual(item.value, received))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return null;
}
