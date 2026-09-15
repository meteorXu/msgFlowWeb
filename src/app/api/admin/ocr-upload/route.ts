import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";
import { exec } from "child_process";
import { promisify } from "util";
import { writeFile, unlink } from "fs/promises";
import { join } from "path";
import { randomBytes } from "crypto";

const execAsync = promisify(exec);

export async function POST(req: NextRequest) {
  try {
    const adminId = await verifyAdminToken();
    if (!adminId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await req.formData();
    const failureEventId = formData.get("failureEventId") as string;
    const channelId = formData.get("channelId") as string;
    const channelName = formData.get("channelName") as string;
    const rootImageKey = formData.get("rootImageKey") as string;
    const feishuMsgId = formData.get("feishuMsgId") as string;
    const file = formData.get("file") as File;

    if (!failureEventId || !file) {
      return NextResponse.json({ error: "Missing failureEventId or file" }, { status: 400 });
    }

    // Verify failure event exists
    const failureEvent = await prisma.ocrFailureEvent.findUnique({
      where: { id: failureEventId },
      select: { id: true, rootImageKey: true, channelId: true, channelName: true, feishuMsgId: true },
    });

    if (!failureEvent) {
      return NextResponse.json({ error: "Failure event not found" }, { status: 404 });
    }

    // Save uploaded file temporarily in shared directory
    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    const tempFileName = `upload_${randomBytes(16).toString("hex")}.${file.name.split(".").pop()}`;

    // Use shared_tmp directory that is mounted in docker-compose
    const sharedTmpDir = process.env.SHARED_TMP_DIR || "/opt/msgflow/shared_tmp";
    const tempFilePath = join(sharedTmpDir, tempFileName);

    await writeFile(tempFilePath, buffer);

    try {
      // Call Python OCR script with failure event context
      const pythonScript = process.env.MSGFLOWTRADING_DIR
        ? join(process.env.MSGFLOWTRADING_DIR, "ocr_admin_upload.py")
        : "/opt/msgflow/msgflowtrading/ocr_admin_upload.py";
      const { stdout, stderr } = await execAsync(
        `python "${pythonScript}" "${tempFilePath}" "${failureEvent.channelId || channelId}" "${failureEvent.channelName || channelName}" "${failureEvent.rootImageKey || rootImageKey}" "${failureEvent.feishuMsgId || feishuMsgId}"`,
        {
          timeout: 120000, // 2 minutes timeout
          env: { ...process.env },
        }
      );

      // Parse result from Python script
      const lines = stdout.trim().split("\n");
      const lastLine = lines[lines.length - 1];

      let result;
      try {
        result = JSON.parse(lastLine);
      } catch {
        console.error("OCR script output:", stdout);
        console.error("OCR script error:", stderr);
        throw new Error("Failed to parse OCR result");
      }

      if (!result.success) {
        return NextResponse.json(
          { error: result.error || "OCR processing failed" },
          { status: 500 }
        );
      }

      // Mark the failure event as resolved if OCR succeeded
      if (result.ocrStatus === "success") {
        await prisma.ocrFailureEvent.update({
          where: { id: failureEventId },
          data: {
            requestStatus: "resolved",
            resolvedAt: new Date(),
          },
        });
      }

      return NextResponse.json({
        success: true,
        imageKey: result.imageKey,
        ocrText: result.ocrText,
        ocrStatus: result.ocrStatus,
      });
    } finally {
      // Clean up temp file
      try {
        await unlink(tempFilePath);
      } catch (err) {
        console.error("Failed to delete temp file:", err);
      }
    }
  } catch (error) {
    console.error("OCR upload error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}
