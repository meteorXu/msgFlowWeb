/**
 * Format a Date as the wall-clock value stored in PostgreSQL
 * `timestamp without time zone` columns.
 *
 * This project intentionally stores UTC wall-clock values in those columns.
 * Binding a JS Date directly through Prisma raw SQL applies the session
 * timezone (Asia/Shanghai on production), which shifts the comparison by
 * eight hours. Use this helper for every raw comparison against such a column.
 */
export function utcWallClockTimestamp(value: Date): string {
  return value.toISOString().replace("Z", "");
}
