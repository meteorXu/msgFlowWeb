import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";

export async function GET() {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const settings = await prisma.systemSettings.findMany();
    const settingsMap = settings.reduce((acc, s) => {
      acc[s.key] = s.value;
      return acc;
    }, {} as Record<string, string>);
    return Response.json(settingsMap);
  } catch (error) {
    console.error("Failed to fetch settings:", error);
    return new Response("Failed to fetch", { status: 500 });
  }
}

export async function PUT(req: Request) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { key, value } = await req.json();

    if (!key || typeof key !== "string") {
      return new Response("Invalid key", { status: 400 });
    }

    const setting = await prisma.systemSettings.upsert({
      where: { key },
      update: { value },
      create: { key, value },
    });

    return Response.json(setting);
  } catch (error) {
    console.error("Failed to update setting:", error);
    return new Response("Failed to update", { status: 500 });
  }
}