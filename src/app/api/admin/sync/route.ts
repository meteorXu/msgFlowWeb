import { NextRequest } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import fs from "fs";
import path from "path";

export const runtime = "nodejs";

interface SyncStatus {
  lastSyncTime: string | null;
  isRunning: boolean;
  syncEnabled: boolean;
  syncFrequencyMinutes: number;
  isDaemonRunning: boolean;
  daemonWorkers: number;
  manualWorkers: number;
  channels: {
    channelId: string;
    channelName: string;
    channelIcon: string | null;
    latestMessageTime: string | null;
    lastSyncedTime: string | null;
    messageCount: number;
  }[];
  runningLogs: {
    id: string;
    channelId: string;
    channelName: string;
    channelIcon: string | null;
    startedAt: string;
  }[];
  recentLogs: {
    id: string;
    channelId: string;
    channelName: string;
    channelIcon: string | null;
    status: string;
    messageCount: number;
    errorMessage: string | null;
    startedAt: string;
    finishedAt: string | null;
  }[];
}

const syncStatus: SyncStatus = {
  lastSyncTime: null,
  isRunning: false,
  syncEnabled: true,
  syncFrequencyMinutes: 5,
  isDaemonRunning: false,
  daemonWorkers: 1,
  manualWorkers: 1,
  channels: [],
  runningLogs: [],
  recentLogs: [],
};

let daemonProcess: { pid: number } | null = null;
let syncProcess: { pid: number } | null = null;

const STATE_DIR = path.join(process.cwd(), "sync_state");

function getLocalWorkerConfig(): { scriptPath: string; cwd: string } | null {
  if (process.env.ENABLE_LOCAL_SYNC_WORKER !== "1") return null;
  return {
    scriptPath: process.env.SYNC_WORKER_SCRIPT || path.join(process.cwd(), "sync-worker", "sync_worker.py"),
    cwd: process.env.SYNC_WORKER_CWD || process.cwd(),
  };
}

function readChannelCursors(channelId: string, feishuChatIdsJson: string): string | null {
  let latestCursor: string | null = null;
  try {
    const chatIds = JSON.parse(feishuChatIdsJson);
    for (const entry of chatIds) {
      const chatId = typeof entry === "string" ? entry : entry.chat_id;
      const cursorFile = path.join(STATE_DIR, `${chatId}.cursor`);
      if (fs.existsSync(cursorFile)) {
        const content = fs.readFileSync(cursorFile, "utf-8").trim();
        const ts = content.includes("|") ? content.split("|")[1] : content;
        if (ts && ts.length >= 10) {
          if (!latestCursor || ts > latestCursor) {
            latestCursor = ts;
          }
        }
      }
    }
    if (latestCursor) {
      // Convert 10-digit seconds to ISO string
      const date = new Date(parseInt(latestCursor) * 1000);
      return date.toISOString();
    }
  } catch {}
  return null;
}

async function loadSyncSettings() {
  try {
    const settings = await prisma.systemSettings.findMany();
    const settingsMap = settings.reduce((acc, s) => {
      acc[s.key] = s.value;
      return acc;
    }, {} as Record<string, string>);

    syncStatus.syncEnabled = settingsMap.sync_enabled !== "false";
    syncStatus.syncFrequencyMinutes = parseInt(settingsMap.sync_frequency_minutes || "30", 10);
    syncStatus.daemonWorkers = parseInt(settingsMap.sync_daemon_workers || "1", 10);
    syncStatus.manualWorkers = parseInt(settingsMap.sync_manual_workers || "1", 10);
  } catch (error) {
    console.error("Failed to load sync settings:", error);
  }
}

async function loadChannelSyncDetails() {
  try {
    const channels = await prisma.channel.findMany({
      select: { id: true, name: true, icon: true, feishuChatIds: true },
    });

    const channelIds = channels.map((c) => c.id);

    // Get latest message time and count per channel
    const messageStats = await prisma.message.groupBy({
      by: ["channelId"],
      where: { channelId: { in: channelIds } },
      _count: { id: true },
      _max: { createdAt: true },
    });

    const statsMap = new Map(messageStats.map((s) => [s.channelId, {
      count: s._count.id,
      latestTime: s._max.createdAt?.toISOString() || null,
    }]));

    syncStatus.channels = channels.map((c) => ({
      channelId: c.id,
      channelName: c.name,
      channelIcon: c.icon,
      latestMessageTime: statsMap.get(c.id)?.latestTime || null,
      lastSyncedTime: readChannelCursors(c.id, c.feishuChatIds),
      messageCount: statsMap.get(c.id)?.count || 0,
    }));
  } catch (error) {
    console.error("Failed to load channel sync details:", error);
  }
}

async function loadSyncLogs() {
  try {
    // Mark stale running logs (older than 1 hour) as expired
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    await prisma.syncLog.updateMany({
      where: {
        status: "running",
        startedAt: { lt: oneHourAgo },
      },
      data: {
        status: "expired",
        finishedAt: new Date(),
        errorMessage: "Sync timeout - no update received",
      },
    });

    // Get running logs
    const running = await prisma.syncLog.findMany({
      where: { status: "running" },
      include: { channel: { select: { id: true, name: true, icon: true } } },
      orderBy: { startedAt: "desc" },
    });
    syncStatus.runningLogs = running.map((log) => ({
      id: log.id,
      channelId: log.channelId || "",
      channelName: log.channel?.name || "未知频道",
      channelIcon: log.channel?.icon || null,
      startedAt: log.startedAt.toISOString(),
    }));

    // Get recent logs (last 20 completed)
    const recent = await prisma.syncLog.findMany({
      where: { status: { in: ["success", "error"] } },
      include: { channel: { select: { id: true, name: true, icon: true } } },
      orderBy: { startedAt: "desc" },
      take: 20,
    });
    syncStatus.recentLogs = recent.map((log) => ({
      id: log.id,
      channelId: log.channelId || "",
      channelName: log.channel?.name || "未知频道",
      channelIcon: log.channel?.icon || null,
      status: log.status,
      messageCount: log.messageCount,
      errorMessage: log.errorMessage || null,
      startedAt: log.startedAt.toISOString(),
      finishedAt: log.finishedAt?.toISOString() || null,
    }));
  } catch (error) {
    console.error("Failed to load sync logs:", error);
  }
}

export async function GET() {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  await loadSyncSettings();
  await loadChannelSyncDetails();
  await loadSyncLogs();
  return Response.json(syncStatus);
}

export async function POST(req: NextRequest) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const { action } = body;

  await loadSyncSettings();

  if (action === "start-daemon") {
    if (syncStatus.isDaemonRunning) {
      return Response.json({ error: "Daemon already running" }, { status: 409 });
    }

    try {
      const { spawn } = await import("child_process");

      const worker = getLocalWorkerConfig();
      if (!worker) {
        return Response.json(
          { error: "Local sync worker is disabled. Run the worker as a separate process." },
          { status: 501 },
        );
      }

      const pythonCmd = process.platform === "win32" ? "python" : "python3";

      const child = spawn(pythonCmd, [
        worker.scriptPath,
        "--daemon",
        "--interval",
        String(syncStatus.syncFrequencyMinutes),
        "--workers",
        String(syncStatus.daemonWorkers),
      ], {
        cwd: worker.cwd,
        detached: true,
        stdio: "ignore",
      });

      child.unref();
      daemonProcess = { pid: child.pid ?? 0 };
      syncStatus.isDaemonRunning = true;

      return Response.json({
        message: "Daemon started",
        pid: child.pid,
        intervalSeconds: syncStatus.syncFrequencyMinutes,
      });
    } catch (error) {
      console.error("Failed to start daemon:", error);
      return Response.json({ error: "Failed to start daemon" }, { status: 500 });
    }
  }

  if (action === "stop-daemon") {
    if (daemonProcess) {
      try {
        process.kill(daemonProcess.pid, "SIGTERM");
      } catch {
        // Process may already be dead
      }
      daemonProcess = null;
    }
    syncStatus.isDaemonRunning = false;
    return Response.json({ message: "Daemon stopped" });
  }

  // Default: one-shot sync (only blocks when no action and sync already running)
  if (!action && syncStatus.isRunning) {
    return Response.json({ error: "Sync already in progress" }, { status: 409 });
  }

  if (action === "cancel-sync") {
    let killed = false;
    if (syncProcess && syncProcess.pid) {
      try {
        const { execSync } = await import("child_process");
        // Use taskkill to forcefully terminate the process
        if (process.platform === "win32") {
          execSync(`taskkill /F /PID ${syncProcess.pid}`, { stdio: "ignore" });
          killed = true;
        } else {
          process.kill(syncProcess.pid, "SIGTERM");
          killed = true;
        }
      } catch (e) {
        console.error("Failed to kill process:", e);
        // Process may already be dead or not accessible, but that's ok
        killed = true;
      }
    } else {
      // No process running, consider it a successful cancel
      killed = true;
    }
    syncProcess = null;
    syncStatus.isRunning = false;

    // Clear all running sync logs
    try {
      await prisma.syncLog.updateMany({
        where: { status: "running" },
        data: {
          status: "cancelled",
          finishedAt: new Date(),
          errorMessage: "Sync cancelled by user",
        },
      });
    } catch (e) {
      console.error("Failed to clear sync logs:", e);
    }

    return Response.json({ message: killed ? "Sync cancelled" : "No sync to cancel" });
  }

  syncStatus.isRunning = true;

  try {
    const { spawn } = await import("child_process");

    const worker = getLocalWorkerConfig();
    if (!worker) {
      syncStatus.isRunning = false;
      return Response.json(
        { error: "Local sync worker is disabled. Run the worker as a separate process." },
        { status: 501 },
      );
    }

    const pythonCmd = process.platform === "win32" ? "python" : "python3";

    const child = spawn(pythonCmd, [worker.scriptPath, "--workers", String(syncStatus.manualWorkers)], {
      cwd: worker.cwd,
      detached: true,
      stdio: "ignore",
    });

    child.unref();
    syncProcess = { pid: child.pid ?? 0 };

    syncStatus.lastSyncTime = new Date().toISOString();

    return Response.json({
      message: "Sync started",
      lastSyncTime: syncStatus.lastSyncTime,
    });
  } catch (error) {
    syncStatus.isRunning = false;
    console.error("Failed to start sync:", error);
    return Response.json({ error: "Failed to start sync" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { syncEnabled, syncFrequencyMinutes, daemonWorkers, manualWorkers } = await req.json();

    if (typeof syncEnabled === "boolean") {
      syncStatus.syncEnabled = syncEnabled;
    }
    if (typeof syncFrequencyMinutes === "number") {
      syncStatus.syncFrequencyMinutes = syncFrequencyMinutes;
    }
    if (typeof daemonWorkers === "number") {
      syncStatus.daemonWorkers = Math.max(1, Math.min(daemonWorkers, 10));
    }
    if (typeof manualWorkers === "number") {
      syncStatus.manualWorkers = Math.max(1, Math.min(manualWorkers, 10));
    }

    // Save to database
    await prisma.systemSettings.upsert({
      where: { key: "sync_enabled" },
      update: { value: String(syncEnabled) },
      create: { key: "sync_enabled", value: String(syncEnabled) },
    });
    await prisma.systemSettings.upsert({
      where: { key: "sync_frequency_minutes" },
      update: { value: String(syncFrequencyMinutes) },
      create: { key: "sync_frequency_minutes", value: String(syncFrequencyMinutes) },
    });
    await prisma.systemSettings.upsert({
      where: { key: "sync_daemon_workers" },
      update: { value: String(syncStatus.daemonWorkers) },
      create: { key: "sync_daemon_workers", value: String(syncStatus.daemonWorkers) },
    });
    await prisma.systemSettings.upsert({
      where: { key: "sync_manual_workers" },
      update: { value: String(syncStatus.manualWorkers) },
      create: { key: "sync_manual_workers", value: String(syncStatus.manualWorkers) },
    });

    return Response.json({
      syncEnabled: syncStatus.syncEnabled,
      syncFrequencyMinutes: syncStatus.syncFrequencyMinutes,
      daemonWorkers: syncStatus.daemonWorkers,
      manualWorkers: syncStatus.manualWorkers,
    });
  } catch (error) {
    console.error("Failed to update sync config:", error);
    return Response.json({ error: "Failed to update" }, { status: 500 });
  }
}
