export function shouldFallback(error: string): boolean {
  const n = error.toLowerCase();
  return (
    n.includes("http 429") ||
    n.includes("http 401") ||
    n.includes("http 403") ||
    n.includes("http 500") ||
    n.includes("http 502") ||
    n.includes("http 503") ||
    n.includes("http 504") ||
    n.includes("unauthorized") ||
    n.includes("forbidden") ||
    n.includes("api key") ||
    n.includes("quota") ||
    n.includes("insufficient") ||
    n.includes("rate limit") ||
    n.includes("usage limit") ||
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
