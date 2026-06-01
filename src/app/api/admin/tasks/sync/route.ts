import { NextRequest, NextResponse } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";

export async function POST(req: NextRequest) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { pollingInterval, tasks } = body;

    // Save polling interval to SystemSettings
    if (typeof pollingInterval === "number") {
      await prisma.systemSettings.upsert({
        where: { key: "polling_interval" },
        update: { value: String(pollingInterval) },
        create: {
          key: "polling_interval",
          value: String(pollingInterval),
          description: "Task scheduler polling interval in seconds",
        },
      });
    }

    // Save task configurations to SystemSettings
    if (tasks && Array.isArray(tasks)) {
      // Store as JSON string
      await prisma.systemSettings.upsert({
        where: { key: "task_configs" },
        update: { value: JSON.stringify(tasks) },
        create: {
          key: "task_configs",
          value: JSON.stringify(tasks),
          description: "Task configurations from scheduler GUI",
        },
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("tasks/sync error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}

export async function GET() {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const settings = await prisma.systemSettings.findUnique({
      where: { key: "task_configs" },
    });

    const pollingSetting = await prisma.systemSettings.findUnique({
      where: { key: "polling_interval" },
    });

    return NextResponse.json({
      tasks: settings ? JSON.parse(settings.value) : [],
      pollingInterval: pollingSetting ? parseInt(pollingSetting.value) : 30,
    });
  } catch (error) {
    console.error("tasks/sync GET error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}