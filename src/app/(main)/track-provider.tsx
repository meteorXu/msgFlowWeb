"use client";

import { useTrackPageViews } from "@/lib/track";

export function TrackProvider({ children }: { children: React.ReactNode }) {
  useTrackPageViews();
  return <>{children}</>;
}
