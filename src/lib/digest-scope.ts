/**
 * LLM 汇总要按用户可见的频道过滤。
 *
 * 汇总是全局算的（一次调用、覆盖所有频道），但频道内容是按订阅售卖的 ——
 * 汇总里出现用户没订阅的频道，就等于把别人买的内容漏出去了。
 *
 * 要点格式：`频道名｜要点`。没有「｜」前缀的是市场层面的结论，保留 ✅。
 */

export function filterDigestPoints(
  points: string[],
  visibleChannelNames: Set<string> | null,
): string[] {
  if (!visibleChannelNames) return points;
  return points.filter((point) => {
    const at = point.indexOf("｜");
    if (at <= 0) return true; // 市场层面的结论
    const channel = point.slice(0, at).trim();
    // 认不出来的前缀当市场层面处理 —— 宁可多留一条，也不要漏掉别人的内容
    return visibleChannelNames.has(channel);
  });
}
