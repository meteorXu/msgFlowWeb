import { listDailyRecapDates } from "@/lib/daily-recap";
import { RecapClient } from "./recap-client";

export const dynamic = "force-dynamic";

/**
 * The lookback of the recap.
 *
 * The report of a day is a fact that was written once (15:50, after the
 * close), so the days that can be shown are the days that have a report -
 * the list comes out of the database, and the date in the url is checked
 * again on the server (the api answers 404 for a day without a report).
 */
export default async function RecapPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const { date } = await searchParams;
  const dates = await listDailyRecapDates(120).catch(() => [] as string[]);
  return <RecapClient initialDate={date?.trim() || null} dates={dates} />;
}
