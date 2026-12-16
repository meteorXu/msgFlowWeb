/**
 * How far behind the classification of the live window is.
 *
 * The oldest task that is still waiting says for how long the pipeline has
 * not moved. Ten minutes is the line: the drain runs every two minutes, so
 * a task that waits longer than that is a backlog, not the normal churn.
 *
 * This module is deliberately free of imports: the feed is a client
 * component, and the module that reads the ledger pulls in the cache and
 * with it the redis client, which a browser bundle cannot build.
 */
export function classificationBacklog(
  result: {
    isToday?: boolean;
    oldestPendingTaskAt?: string | null;
    pendingTaskCount?: number | null;
  },
  now: Date = new Date(),
): { minutes: number; count: number } | null {
  if (!result.isToday) return null;
  const oldest = result.oldestPendingTaskAt ? new Date(result.oldestPendingTaskAt) : null;
  if (!oldest || Number.isNaN(oldest.getTime())) return null;
  const minutes = Math.floor((now.getTime() - oldest.getTime()) / 60000);
  if (minutes < 10) return null;
  return { minutes, count: result.pendingTaskCount ?? 0 };
}
