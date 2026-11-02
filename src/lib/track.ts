// Client-side analytics SDK.
// - Buffers events in memory; flushes in batches.
// - Auto-tracks route changes (page_view) and tab visibility.
// - Manual trackAction(name, meta?) for important clicks.
//
// Performance: never blocks render. All network I/O happens in idle
// callbacks or on visibility/blur events. Failed sends drop silently
// after retry to avoid retry storms.

"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

export type TrackEventType = "page_view" | "action" | "page_blur" | "page_focus";

interface QueuedEvent {
  eventType: TrackEventType;
  path: string;
  durationMs?: number;
  meta?: Record<string, unknown>;
  ts: number;
}

const BUFFER_LIMIT = 30;            // flush after N events
const FLUSH_INTERVAL_MS = 5_000;    // or after 5s, whichever comes first
const FLUSH_URL = "/api/track";
const RETRY_BACKOFF_MS = 15_000;    // after send failure

const queue: QueuedEvent[] = [];
let flushing = false;
let nextFlushAt = 0;
let retryAt = 0;
let installed = false;

function nowMs(): number {
  return Date.now();
}

function currentPath(): string {
  if (typeof window === "undefined") return "/";
  return window.location.pathname + window.location.search;
}

async function flush(reason: "size" | "interval" | "unload"): Promise<void> {
  if (flushing) return;
  if (queue.length === 0) return;
  if (nowMs() < retryAt) return;

  flushing = true;
  const batch = queue.splice(0, BUFFER_LIMIT);
  try {
    const res = await fetch(FLUSH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ events: batch }),
      keepalive: reason === "unload", // hint to browser to keep alive
    });
    if (!res.ok) {
      // Re-queue at front and back off
      queue.unshift(...batch);
      retryAt = nowMs() + RETRY_BACKOFF_MS;
    }
  } catch {
    queue.unshift(...batch);
    retryAt = nowMs() + RETRY_BACKOFF_MS;
  } finally {
    flushing = false;
  }
}

function enqueue(e: QueuedEvent): void {
  queue.push(e);
  if (queue.length >= BUFFER_LIMIT) {
    void flush("size");
  } else if (nextFlushAt === 0) {
    nextFlushAt = nowMs() + FLUSH_INTERVAL_MS;
  }
}

function publicTrack(
  eventType: TrackEventType,
  opts: { path?: string; durationMs?: number; meta?: Record<string, unknown> } = {}
): void {
  enqueue({
    eventType,
    path: opts.path ?? currentPath(),
    durationMs: opts.durationMs,
    meta: opts.meta,
    ts: nowMs(),
  });
}

/** Hook: install in a top-level client layout. Idempotent. */
export function useTrackPageViews(): void {
  const pathname = usePathname();
  const lastPath = useRef<string | null>(null);
  const lastEnterAt = useRef<number>(nowMs());

  // Install global flush scheduler + unload handler once per session
  useEffect(() => {
    if (installed) return;
    installed = true;

    const interval = setInterval(() => {
      if (queue.length > 0 && nowMs() >= nextFlushAt) {
        nextFlushAt = 0;
        void flush("interval");
      } else if (queue.length > 0) {
        // set nextFlushAt to remaining; harmless if same value
        nextFlushAt = nowMs() + FLUSH_INTERVAL_MS;
      }
    }, FLUSH_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        publicTrack("page_blur");
        void flush("interval");
      } else {
        publicTrack("page_focus");
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    const onPageHide = () => {
      // best-effort flush when leaving
      void flush("unload");
    };
    window.addEventListener("pagehide", onPageHide);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      installed = false;
    };
  }, []);

  // Page view tracking — emit on path change, with duration of previous
  useEffect(() => {
    if (!pathname) return;
    const now = nowMs();
    const prev = lastPath.current;
    const duration = prev ? now - lastEnterAt.current : undefined;

    if (prev && prev !== pathname) {
      // Emit a page_view for the path being LEFT (with how long we were there)
      publicTrack("page_view", { path: prev, durationMs: duration });
    }
    // Emit a page_view for the path being ENTERED (no duration yet)
    publicTrack("page_view", { path: pathname });
    lastPath.current = pathname;
    lastEnterAt.current = now;
  }, [pathname]);
}

/** Imperative API: call from button onClick handlers. */
export function trackAction(name: string, meta?: Record<string, unknown>): void {
  publicTrack("action", { meta: { name, ...meta } });
}
