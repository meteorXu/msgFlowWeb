import { NextRequest, NextResponse } from "next/server";
import { handleRegistration } from "@/lib/registration";

export async function POST(req: NextRequest) {
  try {
    const remoteIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
    const result = await handleRegistration(await req.json(), remoteIp);
    return NextResponse.json(result.body, { status: result.status ?? 200 });
  } catch (error) {
    console.error("Registration error:", error);
    return NextResponse.json({ message: "注册失败" }, { status: 500 });
  }
}
