type LogFields = Record<string, unknown>;

function scrub(value: unknown): unknown {
  if (typeof value !== "string") return value;
  if (value.length <= 12) return value;
  return `${value.slice(0, 6)}...${value.slice(-4)}`;
}

function normalize(fields: LogFields | undefined): LogFields {
  if (!fields) return {};
  const out: LogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    const lower = key.toLowerCase();
    out[key] = lower.includes("token") || lower.includes("secret") || lower.includes("key")
      ? scrub(value)
      : value;
  }
  return out;
}

export function requestId(prefix = "req"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function logInfo(scope: string, message: string, fields?: LogFields): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", scope, message, ...normalize(fields) }));
}

export function logWarn(scope: string, message: string, fields?: LogFields): void {
  console.warn(JSON.stringify({ ts: new Date().toISOString(), level: "warn", scope, message, ...normalize(fields) }));
}

export function logError(scope: string, message: string, error: unknown, fields?: LogFields): void {
  const err = error instanceof Error
    ? { errorName: error.name, errorMessage: error.message, stack: error.stack }
    : { errorMessage: String(error) };
  console.error(JSON.stringify({
    ts: new Date().toISOString(),
    level: "error",
    scope,
    message,
    ...normalize(fields),
    ...err,
  }));
}
