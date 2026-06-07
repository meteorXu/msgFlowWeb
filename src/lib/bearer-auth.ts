import { NextRequest, NextResponse } from "next/server";

export function requireBearerSecret(req: NextRequest, envName: string): NextResponse | null {
  const expected = process.env[envName];
  if (!expected) {
    return NextResponse.json(
      { error: `${envName} is not configured` },
      { status: 503 },
    );
  }

  const authHeader = req.headers.get("authorization");
  if (authHeader !== `Bearer ${expected}`) {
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

  const authHeader = req.headers.get("authorization");
  if (!configured.some((item) => authHeader === `Bearer ${item.value}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return null;
}
