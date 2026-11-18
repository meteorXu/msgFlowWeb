/**
 * LLM 汇总要点的「按频道归并」。
 *
 * 模型输出的要点形如「频道名｜要点」（见 @/lib/channel-digest 的提示词），
 * 同一个频道经常出现好几条 —— 页面上如果一条一个序号，
 * 看到的就是「1. 盘面说｜早盘低吸… 2. 盘面说｜买入华威技术」，
 * 同一个频道占了两个号，读起来像两件事。
 *
 * 规矩：**一个频道一个序号**，该频道的要点合并成一段。
 * 抽成纯函数是为了能写回归测试 —— 这条一旦被改回去，
 * 症状只是「看着有点怪」，代码上很难一眼看出来。
 */

/** 要点里的频道分隔符（全角竖线）。 */
export const CHANNEL_SEP = "｜";

/** 合并同一个频道的多条要点时用的分隔符。 */
const POINT_JOIN = "；";

/** 频道名最长多少字 —— 再长就是模型把正文写进频道名了。 */
const MAX_CHANNEL_LEN = 24;

/** 按频道分组后的要点。 */
export interface DigestChannelGroup {
  /** 频道名；没有频道前缀的点归到 null（整体） */
  channel: string | null;
  points: string[];
}

/**
 * 把要点按频道分组。
 *
 * 按第一个「｜」切开 —— 取不到前缀就整条平铺，
 * 老汇总（没有频道前缀）也能正常显示。
 */
export function groupDigestPoints(points: string[]): DigestChannelGroup[] {
  const groups: DigestChannelGroup[] = [];
  const index = new Map<string, DigestChannelGroup>();

  for (const raw of points) {
    const point = (raw ?? "").trim();
    if (!point) continue;
    const at = point.indexOf(CHANNEL_SEP);
    const head = at > 0 ? point.slice(0, at).trim() : "";
    const body = at > 0 ? point.slice(at + 1).trim() : point;
    // 前缀太长说明模型把正文写进了频道名 —— 当成普通要点处理
    const channel = head && head.length <= MAX_CHANNEL_LEN ? head : null;
    const text = channel ? body : point;
    if (!text) continue;

    const key = channel ?? "";
    let group = index.get(key);
    if (!group) {
      group = { channel, points: [] };
      index.set(key, group);
      groups.push(group);
    }
    group.points.push(text);
  }

  return groups;
}

/** 归并之后的一条 —— 一个频道一条。 */
export interface DigestEntry {
  /** 频道名；null 表示整体性结论（模型写的、不属于某一个频道的） */
  channel: string | null;
  /** 这一条的正文 —— 该频道的要点合并成一段 */
  text: string;
}

/**
 * 把要点归并成「一个频道一条」。
 *
 * 同一个频道的多条要点用「；」接成一段 ——
 * 页面上就是一个序号、一段话，而不是一串碎片。
 */
export function buildDigestEntries(points: string[]): DigestEntry[] {
  return groupDigestPoints(points).map((group) => ({
    channel: group.channel,
    text: group.points.join(POINT_JOIN),
  }));
}
