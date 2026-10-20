const DEFAULT_TIMEOUT_MS = 5000;

export async function notifyTradingChannelSync(reason: string): Promise<void> {
  const url = process.env.MSGFLOWTRADING_SYNC_WEBHOOK_URL?.trim();
  if (!url) {
    console.warn(`[channel-sync] MSGFLOWTRADING_SYNC_WEBHOOK_URL is not configured; reason=${reason}`);
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const token = process.env.MSGFLOWTRADING_SYNC_TOKEN?.trim();
    if (token) headers["X-Sync-Token"] = token;
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ reason }),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) {
      console.error(`[channel-sync] Trading notification failed: HTTP ${response.status}`);
      return;
    }
    console.info(`[channel-sync] Trading notified: ${reason}`);
  } catch (error) {
    console.error(`[channel-sync] Trading notification error: ${reason}`, error);
  } finally {
    clearTimeout(timeout);
  }
}