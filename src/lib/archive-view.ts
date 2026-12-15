/**
 * 历史归档的取数规则。
 *
 * 两条硬规则（都是踩过坑才定下来的）：
 *
 * 1. **历史日期只读归档，查不到就是查不到 —— 不许回退实时数据。**
 *    回退之后，用户选 11-13 看到的却是今天的内容，
 *    表现就是「回看坏了」。宁可明确告诉他这天没归档。
 *
 * 2. **历史模式不轮询实时数据。**
 *    归档是死的，轮询只会把当天的内容塞进历史页面。
 *
 * 抽成纯函数是为了能写回归测试 —— 这两条一旦被改回去，
 * 页面上的症状是「看着像坏了」，很难从代码上直接看出来。
 */

export type ArchiveSource = "live" | "archived" | "missing";

export interface ArchiveLookup<T> {
  source: ArchiveSource;
  payload: T | null;
}

export async function loadArchivedOrLive<T>(
  date: string | null,
  isToday: boolean,
  readArchived: (date: string) => Promise<T | null>,
  readLive: () => Promise<T>,
): Promise<ArchiveLookup<T>> {
  // 没有指定日期，或者指定的就是今天 → 实时数据
  if (!date || isToday) {
    return { source: "live", payload: await readLive() };
  }
  const payload = await readArchived(date);
  if (!payload) {
    // 查不到就是查不到，不拿实时数据顶
    return { source: "missing", payload: null };
  }
  return { source: "archived", payload };
}

/** 是否该轮询实时数据。历史归档不变，轮询没有意义。 */
export function shouldPollLive(isHistorical: boolean, autoRefresh: boolean): boolean {
  return !isHistorical && autoRefresh;
}

/**
 * Whether the live polling may run in the current visibility state.
 *
 * A background tab does not need fresh data, and polling it anyway spends the
 * database on a window nobody looks at. Coming back to the tab refreshes
 * right away instead of waiting for the next tick.
 */
export function shouldPollInVisibility(
  visibilityState: "visible" | "hidden",
  shouldPoll: boolean,
): boolean {
  return shouldPoll && visibilityState === "visible";
}
