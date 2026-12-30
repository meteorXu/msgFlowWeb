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
 * 匹配规则：
 *   - 全称、6 位代码、显式别名可以在任意位置命中；
 *   - 裸简称必须有词边界（句首或常见动作/数量词之后），且默认必须唯一；
 *   - 歧义简称只有当前文/上下文明确出现某只候选的全称或代码时才解析；
 *   - 绝不靠子串硬猜：东海洋不是海洋王，猎奇智能不是智能自控。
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

/** A bare abbreviation shared by several listed stocks. */
export interface AmbiguousStockMention {
  hintText: string;
  start: number;
  end: number;
  candidates: Array<{ code: string; name: string }>;
}

interface StockRow {
  code: string;
  name: string;
  pinyin: string;
}

const STOCKS: StockRow[] = ((stockTable as { stocks?: StockRow[] }).stocks ?? []) as StockRow[];

/**
 * 不在行情表里、但真实语料中反复出现的股票。
 *
 * 只加入索引，不改动 STOCKS / allStockNames()，避免影响词云等全量输出。
 */
const EXTRA_STOCKS: StockRow[] = [
  { code: "301661", name: "猎奇智能", pinyin: "LQZN" },
];

/**
 * 常用词停用表。
 *
 * 两字简称很容易撞上常用词：「今天」→ 今天国际、「中国」→ 中国国贸……
 * 这些词在消息里出现得太频繁，当成股票会让噪音信号混进来。
 * 显式别名不受此表阻止（例如 华虹 → 华虹宏力）。
 */
const COMMON_TOKENS = new Set(
  ((stockTable as { commonTokens?: string[] }).commonTokens ?? []) as string[],
);

const BY_CODE = new Map<string, StockRow>();
/** 全称 → 股票 */
const BY_NAME = new Map<string, StockRow>();
/** 股票名称前缀（2~4 字）→ 候选股票（用于拼音首字母匹配） */
const BY_PREFIX = new Map<string, StockRow[]>();
/** 股票名称任意 2~4 字子串 → 候选股票（用于简称/别名消歧） */
const BY_NAME_TOKEN = new Map<string, StockRow[]>();
const INDEXED_ROWS: StockRow[] = [];
let MAX_STOCK_NAME_LENGTH = 2;

function addCandidates(
  index: Map<string, StockRow[]>,
  token: string,
  row: StockRow,
  seenTokens?: Set<string>,
): void {
  if (seenTokens) {
    if (seenTokens.has(token)) return;
    seenTokens.add(token);
  }
  const bucket = index.get(token);
  if (!bucket) index.set(token, [row]);
  else if (!bucket.some((item) => item.code === row.code)) bucket.push(row);
}

function indexStock(row: StockRow): void {
  if (!row?.code || !row?.name) return;
  // 可转债（11xxxx / 12xxxx）不是股票 ——
  // 「华胜」既指华胜天成（600410）又指它的可转债（华胜-KY），
  // 算进歧义就永远认不出「华胜」了。
  if (row.code.startsWith("11") || row.code.startsWith("12")) return;
  if (BY_CODE.has(row.code)) return;

  BY_CODE.set(row.code, row);
  BY_NAME.set(row.name, row);
  INDEXED_ROWS.push(row);
  MAX_STOCK_NAME_LENGTH = Math.max(MAX_STOCK_NAME_LENGTH, row.name.length);

  for (let len = 2; len <= Math.min(4, row.name.length); len += 1) {
    addCandidates(BY_PREFIX, row.name.slice(0, len), row);
  }

  // Include every 2~4 char substring so an abbreviation that occurs inside
  // the full name (e.g. 海洋 in 东方海洋 / 大地海洋) can be disambiguated
  // against its complete candidate set instead of silently picking one.
  for (let len = 2; len <= Math.min(4, row.name.length); len += 1) {
    const seen = new Set<string>();
    for (let start = 0; start + len <= row.name.length; start += 1) {
      addCandidates(BY_NAME_TOKEN, row.name.slice(start, start + len), row, seen);
    }
  }
}

for (const row of STOCKS) indexStock(row);
for (const row of EXTRA_STOCKS) indexStock(row);

/**
 * 显式别名：口语里常见、但不在股票表前缀中的写法。
 * 这些别名优先于 COMMON_TOKENS，并且总是映射到唯一股票。
 */
const EXPLICIT_ALIAS_TARGETS: ReadonlyArray<readonly [string, string]> = [
  ["东海洋", "002086"],
  ["贝岭", "600171"],
  ["华虹", "688347"],
  ["猎奇智能", "301661"],
  ["猎奇", "301661"],
];

const ALIAS_BY_TOKEN = new Map<string, StockRow>();
for (const [alias, code] of EXPLICIT_ALIAS_TARGETS) {
  const row = BY_CODE.get(code);
  if (row) ALIAS_BY_TOKEN.set(alias, row);
}
const ALIAS_TOKENS = [...ALIAS_BY_TOKEN.keys()].sort((a, b) => b.length - a.length);

/** 代码 */
const CODE_RE = /\d{6}/g;
/** 「中文前缀 + 拼音首字母」：新华cm / 新华 cm / 三维tx */
const SEGMENT_RE = /([一-龥]{1,6})\s*([A-Za-z]{1,8})/g;
/** 连续中文 run（用于全称/简称扫描） */
const CHINESE_RUN_RE = /[一-龥]{2,}/g;

/**
 * 裸简称左侧允许出现的词。
 *
 * 2~4 字简称没有自然语言分词，不能任意子串匹配；只有在段首，或紧跟在
 * 这些动作/数量/仓位词之后时才开放候选消歧。比如：
 *   - 跌停板加海洋 → 加 后面的海洋进入候选
 *   - 底线思维 → 思维 左侧是底线，不开放
 *   - 今天有 / 华虹我今天有 → 天有 左侧不是词边界，不开放
 */
const SHORT_ALIAS_LEFT_BOUNDARY_WORDS = [
  "买入", "买了", "买回", "买进", "买点", "买", "低吸", "吸",
  "加仓", "加了", "加回", "加", "补仓", "补",
  "卖出", "卖了", "卖", "减仓", "减了", "减", "清仓", "清了", "清",
  "撤了", "撤", "走完", "走了", "走", "留", "留下", "切了", "切", "换",
  "接回", "接", "回补", "回", "继续", "再", "也", "先", "把", "将",
  "和", "与", "跟", "点", "些", "了", "的", "成", "层", "仓位", "仓",
  "股", "手", "关注", "看好", "今天", "早盘", "尾盘", "盘中", "现在",
  "目前", "均线", "附近", "冲高", "拉升", "跌停", "涨停", "板上",
  "分批", "统一", "全部", "直接", "已经", "暂时", "可以", "考虑",
  "准备", "打算", "计划",
];

const SHORT_ALIAS_RIGHT_BOUNDARY_WORDS = [
  "继续", "再", "减仓", "减半", "减", "卖", "清仓", "清空", "清", "走完", "走",
  "取关", "止盈", "止损", "分批", "直接", "现在", "今天", "早盘", "尾盘",
];

function hasShortAliasBoundary(run: string, index: number): boolean {
  if (index === 0) return true;
  const left = run.slice(0, index);
  if (SHORT_ALIAS_LEFT_BOUNDARY_WORDS.some((word) => left.endsWith(word))) {
    return true;
  }
  // "常山继续减" / "绿盟减仓" places the stock first and the verb after it.
  // The right boundary is equally strong evidence that the token is a stock
  // subject; keep it to explicit trade verbs so ordinary prose such as
  // "今天有" never becomes a target.
  const right = run.slice(index);
  return SHORT_ALIAS_RIGHT_BOUNDARY_WORDS.some((word) => right.startsWith(word));
}

/** 中文名称前缀/子串 -> 全部候选股票（导出供持仓消歧用）。 */
export function stockCandidatesByPrefix(
  prefix: string,
): Array<{ code: string; name: string }> {
  const seen = new Set<string>();
  const out: Array<{ code: string; name: string }> = [];
  for (const row of BY_NAME_TOKEN.get(prefix) ?? []) {
    if (seen.has(row.code)) continue;
    seen.add(row.code);
    out.push({ code: row.code, name: row.name });
  }
  const alias = ALIAS_BY_TOKEN.get(prefix);
  if (alias && !seen.has(alias.code)) out.push({ code: alias.code, name: alias.name });
  return out;
}

export function allStockNames(): string[] {
  return STOCKS.map((row) => row.name);
}

function candidatesForToken(token: string): StockRow[] {
  const map = new Map<string, StockRow>();
  for (const row of BY_NAME_TOKEN.get(token) ?? []) map.set(row.code, row);
  const alias = ALIAS_BY_TOKEN.get(token);
  if (alias) map.set(alias.code, alias);
  return [...map.values()];
}

/**
 * 歧义简称的上下文消解。
 *
 * 只有当前文/上下文里出现恰好一只候选的全称或代码时，才把简称解析成
 * 那只股票。「常山」默认不认；但「买入常山，常山北明今天能拿吗」里
 * 常山北明的全名把歧义锁定为 000158。
 */
function disambiguateByNamedCandidate(
  haystack: string,
  token: string,
  candidates: readonly StockRow[],
  mentionEnd?: number,
): StockHit | null {
  if (candidates.length <= 1) return null;
  // The token itself is a prefix of every candidate full name. If the full
  // name starts at the token position, that occurrence is the token being
  // disambiguated, not an independent context clue.
  const clueText =
    mentionEnd == null
      ? haystack
      : haystack.slice(0, mentionEnd).replace(token, "\u0000") + haystack.slice(mentionEnd);
  const mentioned = candidates.filter(
    (row) =>
      row.name !== token &&
      (clueText.includes(row.name) || clueText.includes(row.code)),
  );
  return mentioned.length === 1 ? mentioned[0] : null;
}

function extractStockMentions(text: string, context?: string): StockMention[] {
  if (!text) return [];

  const haystack = context ? `${text}\n${context}` : text;
  const picked = new Map<string, StockMention>();
  const add = (row: StockRow, start: number, end: number) => {
    if (start < 0 || end <= start || end > text.length) return;
    const key = `${start}:${end}:${row.code}`;
    if (picked.has(key)) return;
    picked.set(key, {
      code: row.code,
      name: row.name,
      pinyin: row.pinyin ?? "",
      start,
      end,
    });
  };

  // Explicit six-digit codes have unambiguous positions.
  for (const match of text.matchAll(CODE_RE)) {
    const row = BY_CODE.get(match[0]);
    const at = match.index ?? 0;
    if (row) add(row, at, at + match[0].length);
  }

  // Chinese prefix + pinyin initials, e.g. 新华cm / 新华 cm / 三维tx.
  for (const match of text.matchAll(SEGMENT_RE)) {
    const at = match.index ?? 0;
    const chinese = match[1];
    const letters = match[2].toUpperCase();
    for (let len = Math.min(4, chinese.length); len >= 2; len -= 1) {
      const prefix = chinese.slice(-len);
      const matched = (BY_PREFIX.get(prefix) ?? []).filter(
        (row) => (row.pinyin ?? "").toUpperCase().slice(prefix.length) === letters,
      );
      if (matched.length === 1) {
        add(matched[0], at + chinese.length - len, at + match[0].length);
        break;
      }
      if (matched.length > 1) {
        const resolved = disambiguateByNamedCandidate(haystack, prefix, matched);
        if (resolved) {
          add(resolved, at + chinese.length - len, at + match[0].length);
          break;
        }
      }
    }
  }

  // Full stock names are safe wherever they occur, even inside a longer run.
  for (const run of text.matchAll(CHINESE_RUN_RE)) {
    const value = run[0];
    const base = run.index ?? 0;
    for (let len = Math.min(MAX_STOCK_NAME_LENGTH, value.length); len >= 2; len -= 1) {
      for (let i = 0; i + len <= value.length; i += 1) {
        const row = BY_NAME.get(value.slice(i, i + len));
        if (row) add(row, base + i, base + i + len);
      }
    }
  }

  // Explicit aliases: always safe, regardless of COMMON_TOKENS.
  for (const alias of ALIAS_TOKENS) {
    const row = ALIAS_BY_TOKEN.get(alias);
    if (!row) continue;
    let from = 0;
    while (from <= text.length - alias.length) {
      const at = text.indexOf(alias, from);
      if (at < 0) break;
      add(row, at, at + alias.length);
      from = at + alias.length;
    }
  }

  // Bare abbreviations: only at a word boundary, never a raw substring guess.
  for (const run of text.matchAll(CHINESE_RUN_RE)) {
    const value = run[0];
    const base = run.index ?? 0;
    for (let len = Math.min(4, value.length); len >= 2; len -= 1) {
      for (let i = 0; i + len <= value.length; i += 1) {
        const token = value.slice(i, i + len);
        if (BY_NAME.has(token) || ALIAS_BY_TOKEN.has(token)) continue;
        if (COMMON_TOKENS.has(token)) continue;
        // A short token must be a known stock-name prefix; that keeps
        // generic substrings such as 股份 out of the candidate scan.
        if (!BY_PREFIX.has(token)) continue;
        if (!hasShortAliasBoundary(value, i)) continue;
        const candidates = candidatesForToken(token);
        if (candidates.length === 1) {
          add(candidates[0], base + i, base + i + len);
        } else if (candidates.length > 1) {
          const resolved = disambiguateByNamedCandidate(haystack, token, candidates);
          if (resolved) add(resolved, base + i, base + i + len);
        }
      }
    }
  }

  const candidates = [...picked.values()].sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    const lengthDiff = (b.end - b.start) - (a.end - a.start);
    if (lengthDiff !== 0) return lengthDiff;
    return a.code.localeCompare(b.code);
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

/**
 * 这段文字里有没有提到某只股票（取第一个命中的）。
 *
 * 命中才算 —— 歧义的（能对上多只）不算，
 * 因为「硬认成某一只票」比「不填标的」更糟。
 */
export function findStockInSegment(segment: string): StockHit | null {
  if (!segment) return null;
  const direct = extractStockMentions(segment)[0];
  if (direct) return direct;
  const compact = segment.replace(/\s+/g, "");
  if (compact !== segment) return extractStockMentions(compact)[0] ?? null;
  return null;
}

/**
 * 整段文字里有没有股票指代。
 *
 * context 是「前文」（同一频道前面几条消息）——
 * 「低吸了」这种省略标的的说法，靠上下文认。
 */
export function hasStockReference(text: string, context?: string): boolean {
  if (text && extractStockMentions(text, context).length > 0) return true;
  if (context && extractStockMentions(context).length > 0) return true;
  return false;
}

/** 文字里出现过的股票（取第一个命中的）。 */
export function findStockInText(text: string, context?: string): StockHit | null {
  if (!text) return null;
  return extractStockMentions(text, context)[0] ?? null;
}

/**
 * Position-aware stock mentions used by clause binding.
 *
 * Every helper now shares the same mention extractor, so analyzePaperIntents
 * (findStocksInText) and clause binding (findStockMentionsInText) can never
 * disagree about which stocks are in a message.
 */
export function findStockMentionsInText(
  text: string,
  context?: string,
): StockMention[] {
  return extractStockMentions(text, context);
}

/**
 * Bare abbreviations that cannot be resolved to one stock.
 *
 * This is deliberately separate from extractStockMentions: ambiguity must not
 * become a guess in the unique-target path, but the paper desk still needs the
 * raw hint so a sell can be bound later against the account's actual holdings.
 */
export function findAmbiguousStockMentions(
  text: string,
  context?: string,
): AmbiguousStockMention[] {
  if (!text) return [];
  const haystack = context ? `${text}\n${context}` : text;
  const resolved = extractStockMentions(text, context);
  const out: AmbiguousStockMention[] = [];

  for (const run of text.matchAll(CHINESE_RUN_RE)) {
    const value = run[0];
    const base = run.index ?? 0;
    for (let len = Math.min(4, value.length); len >= 2; len -= 1) {
      for (let i = 0; i + len <= value.length; i += 1) {
        const token = value.slice(i, i + len);
        if (BY_NAME.has(token) || ALIAS_BY_TOKEN.has(token)) continue;
        if (COMMON_TOKENS.has(token)) continue;
        if (!hasShortAliasBoundary(value, i)) continue;
        const candidates = candidatesForToken(token);
        if (candidates.length <= 1) continue;
        // Use only the context outside the token itself. 常山 is a prefix of
        // 常山北明, so searching the original text would always find a
        // "full-name clue" and silently suppress the ambiguity.
        const start = base + i;
        const end = start + len;
        const clueText =
          haystack.slice(0, start) + "\u0000" + haystack.slice(end);
        if (disambiguateByNamedCandidate(clueText, token, candidates)) continue;
        const overlapsResolved = resolved.some(
          (mention) => start < mention.end && mention.start < end,
        );
        if (overlapsResolved) continue;
        if (out.some((mention) => start < mention.end && mention.start < end)) continue;
        out.push({
          hintText: token,
          start,
          end,
          candidates: candidates.map((candidate) => ({
            code: candidate.code,
            name: candidate.name,
          })),
        });
      }
    }
  }

  return out.sort((a, b) => a.start - b.start || b.end - a.end);
}

/** 这段文字里出现过的所有股票（按出现顺序去重）。 */
export function findStocksInText(text: string, context?: string): StockHit[] {
  const out: StockHit[] = [];
  const seen = new Set<string>();
  for (const mention of extractStockMentions(text, context)) {
    if (seen.has(mention.code)) continue;
    seen.add(mention.code);
    out.push({
      code: mention.code,
      name: mention.name,
      pinyin: mention.pinyin,
    });
  }
  return out;
}
