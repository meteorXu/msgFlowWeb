import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";
import { performOCR } from "@/lib/ocr-service";
import { applySuccessfulOcrToImage } from "@/lib/ocr-ledger-propagation";

export async function POST(req: NextRequest) {
  try {
    const adminId = await verifyAdminToken();
    if (!adminId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await req.formData();
    const failureEventId = formData.get("failureEventId") as string;
    const file = formData.get("file") as File;

    if (!failureEventId || !file) {
      return NextResponse.json({ error: "Missing failureEventId or file" }, { status: 400 });
    }

    // Verify failure event exists
    const failureEvent = await prisma.ocrFailureEvent.findUnique({
      where: { id: failureEventId },
      select: {
        id: true,
        rootImageKey: true,
        failedImageKey: true,
        channelId: true,
        channelName: true,
        feishuMsgId: true,
      },
    });

    if (!failureEvent) {
      return NextResponse.json({ error: "Failure event not found" }, { status: 404 });
    }

    // Convert file to base64
    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    const imageBase64 = buffer.toString("base64");

    // Perform OCR directly in Web process
    const ocrResult = await performOCR(imageBase64);

    if (!ocrResult.success || !ocrResult.text?.trim()) {
      // A failed retry must not overwrite an earlier successful OCR result for
      // the same root image. Only unresolved rows are marked failed.
      await prisma.messageImage.updateMany({
        where: {
          imageKey: failureEvent.rootImageKey,
          NOT: { ocrStatus: "success" },
        },
        data: {
          ocrStatus: "failed",
          ocrText: `Admin re-OCR failed: ${ocrResult.errors.map(e => `${e.provider}: ${e.error}`).join("; ")}`,
        },
      });

      return NextResponse.json({
        success: false,
        imageKey: failureEvent.failedImageKey,
        errors: ocrResult.errors,
      });
    }

    const propagation = await applySuccessfulOcrToImage(prisma, {
      rootImageKey: failureEvent.rootImageKey,
      ocrText: ocrResult.text,
      reason: "admin_ocr_retry",
    });

    // Mark ALL failure events for this rootImageKey as resolved
    await prisma.ocrFailureEvent.updateMany({
      where: { rootImageKey: failureEvent.rootImageKey },
      data: {
        requestStatus: "resolved",
        resolvedAt: new Date(),
      },
    });

    return NextResponse.json({
      success: true,
      imageKey: failureEvent.failedImageKey,
      ocrText: ocrResult.text,
      ocrStatus: "success",
      provider: ocrResult.provider,
      model: ocrResult.model,
      latency: ocrResult.latency,
      errors: ocrResult.errors,
      propagation,
    });
  } catch (error) {
    console.error("OCR upload error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}
