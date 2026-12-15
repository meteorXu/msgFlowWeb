/**
 * 每个频道的 LLM 汇总单独存一份，键的规则和「哪些该删」在这里。
 *
 * 单独成文件是因为这两件事是纯逻辑 —— 不牵扯 prisma，能直接写回归测试。
 */

/** 所有单频道汇总的键前缀。 */
export const CHANNEL_KEY_PREFIX = "channel_digest_channel";

/** 某个频道某类汇总的键。 */
export function channelDigestKey(kind: string, channel: string): string {
  return `${CHANNEL_KEY_PREFIX}:${kind}:${channel}`;
}

/**
 * 这一轮没有信号的频道，旧的记录要删掉 —— 返回要删的键。
 *
 * **不删会出什么问题**（2026-11-18 真实发生过）：
 * 每个频道的汇总单独存着，页面按用户订阅把它们拼起来。
 * 某个频道今天没有命中信号 → 这一轮根本不会给它写记录 →
 * 它前几天的那份就一直躺在库里，被当成今天的要点显示出来
 * （「BS小圈｜4.40元低吸龙江交通」就是 11-17 11:00 写的那份）。
 *
 * @param existingKeys 库里现有的单频道汇总键
 * @param currentKeys 这一轮真正写了的键
 */
export function staleChannelDigestKeys(
  existingKeys: string[],
  currentKeys: string[],
): string[] {
  const current = new Set(currentKeys);
  return existingKeys.filter((key) => !current.has(key));
}

/**
 * 归档时要清掉的「实时快照」键。
 *
 * 单频道汇总是**实时**的那份 —— 归档已经把它复制进
 * ChannelSessionArchive 的归档载荷里了。归档之后还留着实时那份，
 * 下一个交易日的 09:00-09:30 就会被页面当成「今天的汇总」读出来。
 *
 * 同时清掉该类型的合并结果。它没有 sessionDate，无法单独证明属于哪一场；
 * 所以只在该类型的归档完成后清理，避免实时摘要继续冒充已完成场次。
 *
 * @param kind 汇总类型
 * @param keys 库里现有的单频道汇总键
 */
export function realtimeSnapshotKeysAfterArchive(
  kind: string,
  keys: string[],
): string[] {
  const prefix = `${CHANNEL_KEY_PREFIX}:${kind}:`;
  const mergedKey = `channel_digest_${kind}`;
  return keys.filter((key) => key.startsWith(prefix) || key === mergedKey);
}

/**
 * 只留下「这一场」的记录。
 *
 * 传了 sessionDate 就是严格匹配：缺期戳的记录一律不要。
 * 不传就是不过滤。
 */
export function filterDigestRecordsForSession<
  T extends { sessionDate?: string | null },
>(records: T[], sessionDate?: string | null): T[] {
  if (!sessionDate) return records;
  return records.filter((record) => record.sessionDate === sessionDate);
}
