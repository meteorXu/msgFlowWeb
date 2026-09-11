import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { generateTodayBrief } from "@/lib/brief";
import { saveBriefToCache, briefKeyForDate } from "@/lib/brief";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, ["ADMIN_INTERNAL_SECRET", "CRON_SECRET"]);
  if (authError) return authError;

  try {
    const result = await generateTodayBrief();

    if (result.ok && result.brief) {
      const key = briefKeyForDate();
      await saveBriefToCache(key, result.brief);

      return NextResponse.json({
        success: true,
        message: "Brief generated successfully",
        key,
        brief: {
          generatedAt: result.brief.generatedAt,
          mode: result.brief.mode,
          model: result.brief.model,
          contentLength: result.brief.content.length,
          contentPreview: result.brief.content.substring(0, 200),
        }
      });
    } else {
      return NextResponse.json({
        success: false,
        error: result.error,
      }, { status: 500 });
    }
  } catch (error) {
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}
