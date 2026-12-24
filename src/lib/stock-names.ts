import stockTable from "../../stock_names.json";

/**
 * 股票名索引 —— 代码 / 全称 / 拼音首字母。
 *
 * 群里写股票的方式五花八门：
 *   - 光洋股份     → 全称
 *   - 光洋         → 简称（要唯一）
 *   - 新华cm       → 中文前缀 + 剩余部分的拼音首字母
 *   - 600519       → 代码
 *
 * 匹配规则（2026-11-20 用户定）：
 *   - 「中文前缀 + 首字母」在**段内**匹配（段内去掉空格）
 *   - 裸简称要**唯一**；歧义时宁可不填标的，也不要硬认成某一只票
 */

export interface StockHit {
  code: string;
  name: string;
  pinyin: string;
}

/** A stock hit tied back to its exact source span. */
export interface StockMention extends StockHit {
  start: number;
  end: number;
}

interface StockRow {
  code: string;
  name: string;
  pinyin: string;
}

const STOCKS: StockRow[] = ((stockTable as { stocks?: StockRow[] }).stocks ?? []) as StockRow[];

/**
 * 常用词停用表。
 *
 * 两字简称很容易撞上常用词：「今天」→ 今天国际、「中国」→ 中国国贸……
 * 这些词在消息里出现得太频繁，当成股票会让噪音信号混进来。
 * 词表是从真实语料里数出来的（出现 150 次以上就算常用词）。
 */
const COMMON_TOKENS = new Set(
  ((stockTable as { commonTokens?: string[] }).commonTokens ?? []) as string[],
);

const BY_CODE = new Map<string, StockRow>();
/** 全称 → 股票 */
const BY_NAME = new Map<string, StockRow>();
/** 中文前缀（2~4 字）→ 候选股票 */
const BY_PREFIX = new Map<string, StockRow[]>();

for (const row of STOCKS) {
  if (!row?.code || !row?.name) continue;
  // 可转债（11xxxx / 12xxxx）不是股票 ——
  // 「华胜」既指华胜天成（600410）又指它的可转债（华胜-KY），
  // 算进歧义就永远认不出「华胜」了。
  if (row.code.startsWith("11") || row.code.startsWith("12")) continue;
  BY_CODE.set(row.code, row);
  BY_NAME.set(row.name, row);
  for (let len = 2; len <= Math.min(4, row.name.length); len += 1) {
    const prefix = row.name.slice(0, len);
    const bucket = BY_PREFIX.get(prefix);
    if (bucket) bucket.push(row);
    else BY_PREFIX.set(prefix, [row]);
  }
}

/** 代码 */
const CODE_RE = /\d{6}/;
/** 「中文前缀 + 拼音首字母」 */
const SEGMENT_RE = /([一-龥]{1,6})([A-Za-z]{1,8})/g;
/** 全量股票名（词云、其它模块用）。 */
/** 中文名称前缀 -> 全部候选股票（导出供持仓消歧用）。 */
export function stockCandidatesByPrefix(
  prefix: string,
): Array<{ code: string; name: string }> {
  return BY_PREFIX.get(prefix) ?? [];
}

export function allStockNames(): string[] {
  return STOCKS.map((row) => row.name);
}

/**
 * 这段文字里有没有提到某只股票。
 *
 * 命中才算 —— 歧义的（能对上多只）不算，
 * 因为「硬认成某一只票」比「不填标的」更糟。
 */
export function findStockInSegment(segment: string): StockHit | null {
  const text = segment.replace(/\s+/g, "");
  if (!text) return null;

  // 代码
  const code = text.match(CODE_RE)?.[0];
  if (code) {
    const hit = BY_CODE.get(code);
    if (hit) return hit;
  }

  // 全称
  const exact = BY_NAME.get(text);
  if (exact) return exact;

  // 「中文前缀 + 拼音首字母」：新华cm → 新华传媒
  //
  // 前缀长度要逐个试：段里可能还带着别的字（「核心参考新华cm」），
  // 只取最长的一段中文会失配 —— 命中的是「参考新华」，不是「新华」。
  for (const seg of text.matchAll(SEGMENT_RE)) {
    const chinese = seg[1];
    const letters = seg[2].toUpperCase();
    for (let len = Math.min(4, chinese.length); len >= 2; len -= 1) {
      const prefix = chinese.slice(-len);
      const candidates = BY_PREFIX.get(prefix) ?? [];
      const matched = candidates.filter(
        (row) => (row.pinyin ?? "").toUpperCase().slice(prefix.length) === letters,
      );
      if (matched.length === 1) return matched[0];
    }
    // 拼音对不上（比如作者写「冰山 ls」，而股票叫「冰山冷热」→ LR），
    // 退回去按**简称本身**认 —— 唯一就行。
    for (let len = Math.min(4, chinese.length); len >= 2; len -= 1) {
      const prefix = chinese.slice(-len);
      if (COMMON_TOKENS.has(prefix)) continue;
      const candidates = BY_PREFIX.get(prefix) ?? [];
      if (candidates.length === 1) return candidates[0];
    }
    // 这一段对不上或对多只 → 试下一段
  }

  // 裸中文（简称）：唯一才算，且不是常用词
  if (text.length >= 2 && text.length <= 4 && /^[一-龥]+$/.test(text)) {
    if (COMMON_TOKENS.has(text)) return null;
    const candidates = BY_PREFIX.get(text) ?? [];
    if (candidates.length === 1) return candidates[0];
  }

  return null;
}

/**
 * 整段文字里有没有股票指代。
 *
 * context 是「前文」（同一频道前面几条消息）——
 * 「低吸了」这种省略标的的说法，靠上下文认。
 */
export function hasStockReference(text: string, context?: string): boolean {
  if (text && findStockInText(text)) return true;
  if (context && findStockInText(context)) return true;
  return false;
}

/**
 * 歧义两字简称的上下文消解。
 *
 * 「常山」既指 常山北明（000158）又指 常山药业（300255），硬认成某一只
 * 比不填更糟，所以默认不认。但如果同一段文字里出现了其中一只的
 * 全名或代码，歧义就被上下文锁定成唯一 —— 这时才返回那只。
 */
function disambiguateByFullName(
  text: string,
  token: string,
  candidates: StockRow[],
): StockHit | null {
  if (candidates.length <= 1) return null;
  const mentioned = candidates.filter(
    (row) => row.name !== token && (text.includes(row.name) || text.includes(row.code)),
  );
  return mentioned.length === 1 ? mentioned[0] : null;
}

/** 文字里出现过的股票（取第一个命中的）。 */
export function findStockInText(text: string): StockHit | null {
  if (!text) return null;
  // 先按标点切段（「新华 cm」「新华,cm」这种段内匹配）
  // 注意：**不按空格切** ——「新华 cm」这种写法要求中文和字母在同一段里。
  const segments = text.split(/[，,。；;！!？?、：:（）()【】\[\]「」"'`\n\r]+/);
  for (const segment of segments) {
    const hit = findStockInSegment(segment);
    if (hit) return hit;
  }
  // 再扫一遍名字（长句里没有标点的情况）——
  // 中文没有词边界，只能把所有子串都试一遍。
  // 只认 3 字以上：2 字的太容易撞上常用词
  // （「今天就 s 了」里的「今天」会撞上「今天国际」）。
  for (const run of text.match(/[一-龥]{2,}/g) ?? []) {
    for (let len = Math.min(4, run.length); len >= 3; len -= 1) {
      for (let i = 0; i + len <= run.length; i += 1) {
        const token = run.slice(i, i + len);
        const candidates = BY_PREFIX.get(token) ?? [];
        if (candidates.length === 1) return candidates[0];
      }
    }
    // 两字的简称也认（「沐曦减了一半」里的「沐曦」），
    // 但常用词不算（「今天」→ 今天国际 这种撞车太常见了）。
    if (run.length >= 2) {
      for (let i = 0; i + 2 <= run.length; i += 1) {
        const token = run.slice(i, i + 2);
        if (COMMON_TOKENS.has(token)) continue;
        const candidates = BY_PREFIX.get(token) ?? [];
        if (candidates.length === 1) return candidates[0];
        // 歧义两字简称：上下文里出现某只候选的全名/代码时，那只才算数。
        // 「平均-5%左右买入常山」撞上 常山北明/常山药业，绝不硬猜；
        // 但「买入常山，常山北明今天能拿吗」里全名把歧义消解成唯一。
        const resolved = disambiguateByFullName(text, token, candidates);
        if (resolved) return resolved;
      }
    }
  }

  // 「利欧3.65左右卖出」「北投3.42左右卖出」：两字简称紧贴
  // 价格数字时，上面的连续汉字扫描从「左右」才开始，会漏掉标的。
  // 只接受空白/标点/数字边界后的两字前缀，并继续排除常用词。
  for (const match of text.matchAll(/(?:^|[^一-龥])([一-龥]{2})(?=\d)/g)) {
    const token = match[1];
    if (COMMON_TOKENS.has(token)) continue;
    const candidates = BY_PREFIX.get(token) ?? [];
    if (candidates.length === 1) return candidates[0];
  }
  // 两字简称和价格之间偶尔有空格：「利欧 3.65左右卖出」。
  for (const match of text.matchAll(/(?:^|[^一-龥])([一-龥]{2})\s+(?=\d)/g)) {
    const token = match[1];
    if (COMMON_TOKENS.has(token)) continue;
    const candidates = BY_PREFIX.get(token) ?? [];
    if (candidates.length === 1) return candidates[0];
  }
  return null;
}

/**
 * Position-aware stock mentions used by clause binding.
 *
 * The older helpers answer "which stocks occur in this message". Paper trading
 * additionally needs to know where each occurrence sits so an action can only
 * be inherited by stocks in the same clause. Keep the older APIs unchanged for
 * classification callers that only need a boolean/first/all-stock result.
 */
export function findStockMentionsInText(text: string): StockMention[] {
  if (!text) return [];

  const candidates: StockMention[] = [];
  const add = (row: StockRow, start: number, end: number) => {
    if (start < 0 || end <= start || end > text.length) return;
    candidates.push({
      code: row.code,
      name: row.name,
      pinyin: row.pinyin ?? "",
      start,
      end,
    });
  };

  // Explicit six-digit codes have unambiguous positions.
  for (const match of text.matchAll(/\d{6}/g)) {
    const row = BY_CODE.get(match[0]);
    if (row) add(row, match.index ?? 0, (match.index ?? 0) + match[0].length);
  }

  // Chinese prefix + pinyin initials, e.g. 新华cm / 三维tx.
  for (const match of text.matchAll(SEGMENT_RE)) {
    const at = match.index ?? 0;
    const chinese = match[1];
    const letters = match[2].toUpperCase();
    for (let len = Math.min(4, chinese.length); len >= 2; len -= 1) {
      const prefix = chinese.slice(-len);
      const matched = (BY_PREFIX.get(prefix) ?? []).filter(
        (row) => (row.pinyin ?? "").toUpperCase().slice(prefix.length) === letters,
      );
      if (matched.length !== 1) continue;
      add(matched[0], at + chinese.length - len, at + match[0].length);
      break;
    }
  }

  // Full names and unique abbreviations. Long candidates are emitted first and
  // overlapping shorter prefixes are discarded below. An ambiguous 2-char
  // prefix is only kept when the surrounding text names one candidate in full
  // or by code, locking the alias to the unique stock (never a guess).
  for (const run of text.matchAll(/[一-龥]{2,}/g)) {
    const value = run[0];
    const base = run.index ?? 0;
    for (let len = Math.min(4, value.length); len >= 2; len -= 1) {
      for (let i = 0; i + len <= value.length; i += 1) {
        const token = value.slice(i, i + len);
        if (len === 2 && COMMON_TOKENS.has(token)) continue;
        const matched = BY_PREFIX.get(token) ?? [];
        if (matched.length === 1) {
          add(matched[0], base + i, base + i + len);
          continue;
        }
        const resolved = disambiguateByFullName(text, token, matched);
        if (resolved) add(resolved, base + i, base + i + len);
      }
    }
  }

  candidates.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    return (b.end - b.start) - (a.end - a.start);
  });

  const mentions: StockMention[] = [];
  let coveredUntil = -1;
  for (const candidate of candidates) {
    if (candidate.start < coveredUntil) continue;
    mentions.push(candidate);
    coveredUntil = candidate.end;
  }
  return mentions;
}

/** 这段文字里出现过的所有股票。 */
export function findStocksInText(text: string): StockHit[] {
  const out: StockHit[] = [];
  const seen = new Set<string>();
  // 注意：**不按空格切** ——「新华 cm」这种写法要求中文和字母在同一段里。
  const segments = text.split(/[，,。；;！!？?、：:（）()【】\[\]「」"'`\n\r]+/);
  for (const segment of segments) {
    // 整段先试（「新华 cm」「三维tx」这种带字母的写法）
    const direct = findStockInSegment(segment);
    if (direct && !seen.has(direct.code)) {
      seen.add(direct.code);
      out.push(direct);
      continue;
    }
    // 再扫段里的中文子串（「买了新易盛」这种没有字母的）
    for (const run of segment.match(/[一-龥]{2,}/g) ?? []) {
      for (let len = Math.min(4, run.length); len >= 2; len -= 1) {
        for (let i = 0; i + len <= run.length; i += 1) {
          const token = run.slice(i, i + len);
          const candidates = BY_PREFIX.get(token) ?? [];
          if (candidates.length !== 1) continue;
          const hit = candidates[0];
          if (!seen.has(hit.code)) {
            seen.add(hit.code);
            out.push(hit);
          }
          break;
        }
      }
    }
  }
  return out;
}
