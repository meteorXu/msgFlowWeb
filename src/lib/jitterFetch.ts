export function jitterMs(min = 0, max = 100): number {
  return Math.floor(min + Math.random() * (max - min));
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function jitterFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  options: { min?: number; max?: number } = {}
): Promise<Response> {
  const min = options.min ?? 0;
  const max = options.max ?? 100;
  await sleep(jitterMs(min, max));
  return fetch(input, init);
}

export async function jitterJson<T = unknown>(
  input: RequestInfo | URL,
  init?: RequestInit,
  options: { min?: number; max?: number } = {}
): Promise<T | null> {
  const res = await jitterFetch(input, init, options);
  if (!res.ok) return null;
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}
