import { NextResponse } from "next/server";
import {
  readWordCloudCache,
  recomputeAndPersistWordCloud,
  WORD_CLOUD_SCOPES,
} from "@/lib/wordcloud";

let inflight: Promise<unknown> | null = null;

export async function GET() {
  try {
    const clouds = await readWordCloudCache();
    const staleScopes = WORD_CLOUD_SCOPES.filter((scope) => (
      clouds[scope].stale || clouds[scope].words.length === 0
    ));

    if (staleScopes.length === 0) {
      return NextResponse.json(
        {
          words: clouds.market.words,
          updatedAt: clouds.market.updatedAt,
          cached: true,
          clouds,
        },
        {
          headers: {
            "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
          },
        },
      );
    }

    if (!inflight) {
      inflight = Promise.all(staleScopes.map((scope) => recomputeAndPersistWordCloud(scope)))
        .catch((error) => {
          console.error("WordCloud background recompute failed:", error);
          return null;
        })
        .finally(() => {
          inflight = null;
        });
    }

    if (clouds.market.words.length > 0 || clouds.research.words.length > 0) {
      return NextResponse.json(
        {
          words: clouds.market.words,
          updatedAt: clouds.market.updatedAt,
          cached: true,
          stale: true,
          clouds,
        },
        {
          headers: {
            "Cache-Control": "no-store",
          },
        },
      );
    }

    return NextResponse.json(
      {
        words: [],
        updatedAt: new Date().toISOString(),
        cached: false,
        pending: true,
        clouds,
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=10, stale-while-revalidate=60",
        },
      },
    );
  } catch (error) {
    console.error("WordCloud API error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
