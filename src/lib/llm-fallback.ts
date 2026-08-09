export function shouldFallback(error: string): boolean {
  const n = error.toLowerCase();
  return (
    n.includes("no model available in provider pool") ||
    n.includes("http 429") ||
    n.includes("http 401") ||
    n.includes("http 403") ||
    n.includes("http 500") ||
    n.includes("http 502") ||
    n.includes("http 503") ||
    n.includes("http 504") ||
    n.includes("fetch failed") ||
    n.includes("connection timed out") ||
    n.includes("connect timed out") ||
    n.includes("recv failure") ||
    n.includes("econnreset") ||
    n.includes("econnrefused") ||
    n.includes("enotfound") ||
    n.includes("unauthorized") ||
    n.includes("forbidden") ||
    n.includes("api key") ||
    n.includes("quota") ||
    n.includes("allocationquota.freetieronly") ||
    n.includes("insufficient") ||
    n.includes("rate limit") ||
    n.includes("usage limit") ||
    n.includes("model unavailable") ||
    n.includes("model is unavailable") ||
    n.includes("model_not_found") ||
    n.includes("model not found") ||
    n.includes("weekly usage") ||
    n.includes("business status 2056") ||
    n.includes("business status 1027") ||
    n.includes("new_sensitive") ||
    n.includes("empty llm content") ||
    n.includes("余额") ||
    n.includes("超限") ||
    n.includes("timeout")
  );
}
