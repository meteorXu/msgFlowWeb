import stockNames from "../../stock_names.json";
import { normalizeHtmlWhitespace } from "@/lib/text-normalize";

/**
 * 交易信号识别。
 *
 * 群里说"买卖"很少直说，多半是暗语："一层"、"加"、"减"、"关注"、"降低关注"。
 * 这套词表是从生产库 8 万条消息、2000 万字里统计出来的（见 README 里的说明），
 * 不是拍脑袋列的 —— 出现频次最高的是「加」26693、「减」7056、「关注」7017、
 * 「买入」3464、「兑现」2442、「仓位」2402、「持仓」2345、「卖出」1920。
 *
 * 分两类：
 *   - 明确动作（买入/卖出/加仓/减仓/上车/下车/…）：看到就是信号
 *   - 弱信号（单字「加」「减」，以及板级词「一层」「首板」…）：
 *     必须附近有股票指代（6 位代码或股票名）才算数，
 *     否则"加"只是"加油""加个好友"之类的噪音。
 *
 * 否定优先：「不加」「没买」「别追」会抵消掉后面的动作词。
 *
 * 还有第三类：**复盘 / 盘前计划**。
 * 收盘后到次日开盘前，各群会发"明日思路""周二思路""11.10 策略""标的：…"这类内容，
 * 说的是还没发生的事。它必须和盘中交易分开 —— 「明日思路：明天买入 600519」
 * 判成买入会让人以为已经成交了。
 */

export type TradingAction =
  | "buy"
  | "sell"
  | "watch"
  | "position"
  | "board"
  | "review"
  | "plan"
  /** 研报 —— 是一份文档，不是一个动作 */
  | "research";

export const TRADING_ACTION_LABELS: Record<TradingAction, string> = {
  buy: "买入",
  sell: "卖出",
  watch: "关注",
  position: "仓位",
  board: "板异动",
  review: "复盘",
  plan: "盘前计划",
  research: "研报",
};

/** 复盘 / 盘前计划 —— 这两类说的是「回头看」和「往前看」，不是盘中操作。 */
export const PLAN_ACTIONS: TradingAction[] = ["review", "plan"];

/** 是否属于「复盘 / 盘前计划」这一档。 */
export function isPlanAction(action: TradingAction): boolean {
  return action === "review" || action === "plan";
}

export interface TradingSignal {
  action: TradingAction;
  /** 命中的词 */
  matched: string[];
  /** 0–1。低于 0.45 基本可以当作噪音 */
  confidence: number;
}

export interface TradingHighlightRange {
  start: number;
  end: number;
  action: TradingAction;
}

/**
 * 词表：每项带权重。
 *
 * 权重来自语料频次与语义强度，不是拍脑袋：
 *   1.00 明确买卖动作（买入/卖出/加仓/减仓/上车/下车/…）
 *   0.90 明确的关注度变化（降低关注/取消关注/加关注/关注度）
 *   0.75 弱信号：单字「加」「减」，且**必须附近有股票指代**
 *   0.70 仓位状态（仓位/持仓/底仓/半仓/满仓/空仓/成本价/均价/套牢）
 *   0.70 板级异动（一层/二层/首板/打板/接力/封板/炸板/撬板）
 *   0.55 裸「关注」——太泛，只在有第二个信号时才作数
 */
export const TERM_WEIGHTS: Record<string, number> = {
  // 买入侧
  买入: 1, 买进: 1, 买回: 1, 买了: 1, 再买: 1, 又买: 1,
  加仓: 1, 上车: 1, 入场: 1, 建仓: 1, 抄底: 1, 低吸: 1,
  埋伏: 1, 潜伏: 1, 抢筹: 1, 吸筹: 1, 拿住: 1, 捂住: 1, 接回: 1, 加关注: 1,
  // 半路 = 半路买入（涨了一段才上车）
  半路: 1, 半路买入: 1, 半路加仓: 1,
  // 卖出侧
  卖出: 1, 卖掉: 1, 卖了: 1, 再卖: 1, 减仓: 1, 清仓: 1, 出手: 1, 离场: 1,
  下车: 1, 兑现: 1, 落袋: 1, 止盈: 1, 解套: 1, 减掉: 1, 减一点: 1, 卖掉一半: 1,
  // 减一半 —— "乐鑫科技减一半"（2026-11-10 09:33）
  减一半: 1, 减了一半: 1,
  // 取关 = 全部卖出（这个说法只在"清仓"时用）
  取关: 1, 取关走人: 1,
  // 吸了 / 回补 —— 建仓的另外几种说法（2026-11-10 09:50「吸了一点点隧原科技」）
  吸了: 1, 回补: 1,
  // 买点 —— "这里有个买点"就是在说买
  买点: 0.9,
  // 短线关注 —— 群里的说法是"我短线做它"，按买入算（2026-11-05 09:42）
  短线关注: 0.9,
  // 关注度变化
  降低关注: 0.9, 降低关注度: 0.9, 减少关注: 0.9, 取消关注: 0.9, 关注度: 0.9,
  // 仓位状态
  仓位: 0.7, 持仓: 0.7, 底仓: 0.7, 半仓: 0.7, 满仓: 0.7, 空仓: 0.7,
  重仓: 0.7, 轻仓: 0.7, 成本价: 0.7, 均价: 0.7, 套牢: 0.7,
  // 板级异动
  一层: 0.7, 二层: 0.7, 三层: 0.7, 首板: 0.7, 二板: 0.7, 三板: 0.7,
  打板: 0.7, 接力: 0.7, 封板: 0.7, 炸板: 0.7, 撬板: 0.7,
  // 翘跌停 = 跌停价买进去 —— 是买入动作，不是板级异动
  // （2026-11-19 10:21「跌停翘了浙文影业」）
  翘跌停: 1, 跌停翘: 1, 翘了跌停: 1, 跌停撬开: 1, 撬跌停: 1,
  // 裸关注：太泛
  关注: 0.55,
};

/** 每个词属于哪一类信号。 */
export const TERM_ACTIONS: Record<string, TradingAction> = {
  买入: "buy", 买进: "buy", 买回: "buy", 买了: "buy", 再买: "buy", 又买: "buy",
  加仓: "buy", 上车: "buy", 入场: "buy", 建仓: "buy", 抄底: "buy", 低吸: "buy",
  埋伏: "buy", 潜伏: "buy", 抢筹: "buy", 吸筹: "buy", 拿住: "buy", 捂住: "buy",
  接回: "buy", 加关注: "buy",
  // 半路 = 半路买入（涨了一段才上车）
  半路: "buy", 半路买入: "buy", 半路加仓: "buy",
  卖出: "sell", 卖掉: "sell", 卖了: "sell", 再卖: "sell", 减仓: "sell", 清仓: "sell",
  出手: "sell", 离场: "sell", 下车: "sell", 兑现: "sell", 落袋: "sell", 止盈: "sell",
  解套: "sell", 减掉: "sell", 减一点: "sell", 卖掉一半: "sell",
  减一半: "sell", 减了一半: "sell",
  // 取关 = 全部卖出（这个说法只在清仓时用）
  取关: "sell", 取关走人: "sell",
  // 吸了 / 回补 / 买点 / 短线关注 —— 买入方向
  吸了: "buy", 回补: "buy", 买点: "buy", 短线关注: "buy",
  降低关注: "watch", 降低关注度: "watch", 减少关注: "watch", 取消关注: "watch",
  关注度: "watch", 关注: "watch",
  仓位: "position", 持仓: "position", 底仓: "position", 半仓: "position",
  满仓: "position", 空仓: "position", 重仓: "position", 轻仓: "position",
  成本价: "position", 均价: "position", 套牢: "position",
  一层: "board", 二层: "board", 三层: "board", 首板: "board", 二板: "board",
  三板: "board", 打板: "board", 接力: "board", 封板: "board", 炸板: "board",
  撬板: "board",
  // 翘跌停 = 跌停价买入
  翘跌停: "buy", 跌停翘: "buy", 翘了跌停: "buy", 跌停撬开: "buy", 撬跌停: "buy",
};

/**
 * 研报类消息的识别词。
 *
 * 研报是**文档**，不是动作 —— 认出它是为了把它从盘前计划、盘中交易、
 * 盘后复盘里剔出去（研报里也会写「买入评级」「目标价」，那不是交易动作）。
 *
 * 一档：命中一个就算 —— 都是研报的行话，日常聊天里基本不出现。
 * 二档：命中两个才算 —— 单独出现有歧义（「等研报出来」「这只票评级很高」）。
 *
 * 词是从实际内容里数出来的（2026-11-19，统计了 20 天）：
 * 财联社脱水研报 / 机构信息 / 2030FY 这三个频道里的高频词，
 * 以及它们在其它频道里的分布。
 */
const RESEARCH_TIER1_TERMS = [
  // 券商/研究机构的专栏与格式词
  "VIP专栏",
  "首次覆盖",
  "盈利预测",
  "目标价",
  "买入评级",
  "增持评级",
  "中性评级",
  "投资评级",
  "投资建议",
  "维持买入",
  "深度报告",
  "业绩速览",
  "近况跟踪",
  "交流纪要",
  "专家交流",
  "电话会",
  "路演",
  "调研纪要",
  "机构调研",
  "调研更新",
  "调研快报",
  "卖方研报",
  "券商研报",
  // 研报里的口吻
  "我们看好",
  "继续看好",
  "我们认为",
  "我们预计",
  "建议关注",
  // 研报的固定段落
  "事件：",
  "【事件】",
  "核心财务",
  "与市场观点的不同",
];

const RESEARCH_TIER2_TERMS = [
  "研报",
  "评级",
  "点评",
  "纪要",
  "调研",
  "上修",
  "下修",
  "卖方",
  "基金调研",
  "预期差",
  "深度",
  "机构",
  "券商",
];

/**
 * 券商/研究机构的简称。
 *
 * 研报消息最明显的特征是开头那个【】——
 * 【天风医药杨松团队】【中信证券互联网&新零售】【国金商社】【国泰海通计算机】。
 * 这些名字本身不出现「证券」两个字，只能按简称认。
 */
const BROKER_NAMES = [
  "天风", "中信", "国金", "国泰", "海通", "华泰", "中金", "招商", "广发",
  "兴业", "东方", "申万", "国盛", "民生", "光大", "长江", "浙商", "东吴",
  "国信", "太平洋", "开源", "西南", "中泰", "东北", "华安", "长城", "东兴",
  "财通", "华西", "山西", "国元", "德邦", "安信", "首创", "银河", "国海",
  "西部", "浙金", "中银", "齐鲁", "华宝", "国盛", "国投", "川财", "华源",
  "高盛", "摩根", "花旗", "瑞银", "瑞信", "美银", "野村", "汇丰", "渣打",
  "麦银", "惠理", "富达", "贝莱德",
];

/**
 * 开头的【券商/团队名】—— 研报消息最稳的特征。
 *
 * 【天风医药杨松团队】这种：括号里是券商简称或者「团队/研究所」这类字眼。
 */
const RESEARCH_BRACKET_RE =
  /【[^】]{0,24}(?:证券|研究所|研究院|团队|工作室|分析师|投研|组|商学社|纺服|医药|计算机|互联网|新零售|通信|电子|食品|机械|化工|军工|地产|农业|银行|非银|传媒|有色|煤炭|汽车|家电|零售|电子|社服|纺服|电新|新能源|宏观|策略)】/;

/** 券商简称出现在【】里。 */
const RESEARCH_BROKER_RE = new RegExp(
  `【[^】]{0,24}(?:${BROKER_NAMES.join("|")})[^】]{0,24}】`,
);

/**
 * 这条消息是不是一份研报。
 *
 * 返回 null 表示不是。
 */
export function detectResearchReport(
  rawText: string,
): { matched: string[]; confidence: number } | null {
  const text = normalizeHtmlWhitespace(rawText ?? "");
  if (!text) return null;

  const matched: string[] = [];

  // 特征一：开头的【券商/团队名】
  const bracket = text.match(RESEARCH_BRACKET_RE)?.[0];
  const broker = text.match(RESEARCH_BROKER_RE)?.[0];
  if (bracket) matched.push(bracket);
  else if (broker) matched.push(broker);

  const tier1 = RESEARCH_TIER1_TERMS.filter((term) => text.includes(term));
  const tier2 = RESEARCH_TIER2_TERMS.filter((term) => text.includes(term));
  matched.push(...tier1, ...tier2);

  const hasStructure = Boolean(bracket || broker);
  if (!hasStructure && tier1.length === 0 && tier2.length < 2) return null;
  // 一个结构特征或一个一档词就够确信；两个二档词次之
  const confidence = hasStructure || tier1.length > 0 ? 1 : 0.7;
  return { matched: Array.from(new Set(matched)), confidence };
}

/** 弱信号：单字，必须附近有股票指代才算数。 */
const WEAK_TERMS: Array<[TradingAction, string]> = [
  ["buy", "加"],
  ["sell", "减"],
];

const WEAK_WEIGHT = 0.75;

/**
 * 复盘类词：看到就是「复盘」。
 *
 * 这些是标题式用法（"复盘" / "今日复盘"），群里发出来基本都在讲
 * 回头看今天或者昨天发生了什么，而不是当下的操作。
 */
export const REVIEW_TERMS: Record<string, number> = {
  复盘: 1,
  复盘一下: 1,
  今日复盘: 1,
  收盘复盘: 1,
  盘后复盘: 1,
  日终复盘: 1,
  昨日复盘: 1,
  上周复盘: 1,
  本周复盘: 1,
  复盘总结: 1,
  复盘要点: 1,
};

/**
 * 盘前 / 次日计划类词。
 *
 * 「明日思路」「盘前思路」这类标题，在 A 股群里几乎都是收盘后发的
 * 次日计划 —— 和盘中「今天买入 600519」是完全不同的两类信息，
 * 混在一起高亮会让人误以为已经成交。
 */
export const PLAN_TERMS: Record<string, number> = {
  明日思路: 1,
  明日计划: 1,
  明天思路: 1,
  明天计划: 1,
  全天思路: 1,
  盘前思路: 1,
  盘前计划: 1,
  明日策略: 1,
  明日打法: 1,
  明日安排: 1,
  明日主线: 1,
  明日关注方向: 1,
  明日操作计划: 1,
  明日交易计划: 1,
  次日思路: 1,
  次日计划: 1,
  后天思路: 1,
  后天计划: 1,
};

/**
 * 需要上下文才算数的词。
 *
 * 光一个「策略」「思路」「计划」说明不了什么 ——
 * 「这个策略不错」是盘中闲聊，「明日策略：低吸 600519」才是盘前计划。
 * 所以这些词必须附近出现计划/复盘类的词才算命中。
 */
export const CONTEXTUAL_TERMS: Array<{
  term: string;
  action: TradingAction;
  /** 附近必须出现的上下文词 */
  context: string[];
  weight: number;
}> = [
  {
    term: "策略",
    action: "plan",
    context: ["计划", "思路", "明日", "明天", "次日", "后天", "盘前", "全天", "复盘"],
    weight: 0.9,
  },
  {
    term: "思路",
    action: "plan",
    context: ["计划", "明日", "明天", "次日", "后天", "盘前", "全天"],
    weight: 0.9,
  },
  {
    term: "计划",
    action: "plan",
    context: ["明日", "明天", "次日", "后天", "盘前", "全天"],
    weight: 0.9,
  },
];

/** 上下文词的搜索半径（字符）。 */
const CONTEXT_RADIUS = 12;

/**
 * 周几 + 思路/计划/打法 → 盘前计划。
 *
 * 「周二思路」「周三计划」「周末复盘」是收盘后最常见的标题形式 ——
 * 周一三五/周X 都有。单独一个「周二」说明不了什么（「周二有人发帖」也带），
 * 所以必须紧跟一个计划/复盘词。
 */
const WEEKDAY_PLAN_RE = /周[一二三四五六日天末][\s]*(?:的)?[\s]*(思路|计划|打法|策略|标的)/g;
const WEEKDAY_REVIEW_RE = /周[一二三四五六日天末][\s]*(?:的)?[\s]*(复盘|回顾|总结)/g;

/**
 * 日期 + 计划词 → 盘前计划。
 *
 * 群里直接写日期：「11.10 策略」「11月10日 思路」「11月10号 标的」。
 * 这个日期指的是**即将到来的交易日** —— 11-09 晚上发「11.10 策略」，
 * 说的是 11-10 那一场。
 *
 * 因此光有日期不算数：
 *   - 必须紧跟计划词（「2026年11月9日 23:35 11.10 策略」里，前一个日期
 *     后面跟的是时间戳，不能算；后一个跟「策略」才算）
 *   - 而且日期要落在参考日往后的 0~3 天内，否则是回顾不是计划
 */
const DATE_PLAN_RE =
  /(\d{1,2})\s*[.\-/月]\s*(\d{1,2})\s*[日号]?\s*(策略|思路|计划|标的|打法)/g;

/** 计划词跟在日期后面，最多允许隔这几个字符（"11.10  策略"）。 */
const DATE_PLAN_GAP = 2;

/**
 * 「加到三成」「进 20%」—— 建仓的另外两种写法。
 *
 * 为什么用正则而不是词表：「加到」后面必须跟数量（加到微信不算），
 * 「进」后面必须跟比例（进步不算）。
 */
const ADD_TO_RE = /加到\s*(?:[0-9]{1,3}|[一二三四五六七八九十两]{1,3})\s*成?/g;
const ENTER_POSITION_RE = /进\s*(?:[0-9]{1,3}|[一二三四五六七八九十两]{1,3})\s*(?:%|成)/g;

/**
 * 「标的：」这种带冒号的形式 —— 直接就是盘前计划的清单头。
 * 单独一个「标的」在盘中闲聊里也常见（「这个标的不错」），
 * 所以只有带冒号、或者附近有未来指向词时才当计划。
 */
const TARGET_COLON_RE = /标的\s*[:：]/g;

/**
 * 单独一个「s」= 卖。
 *
 * 群里有人只发「龙江交通，5.12 s」这种 —— 股票 + 价格 + s，
 * s 就是 sell，属于确定信号（2026-11-18 11:15）。
 *
 * 误伤要挡干净：
 *   - 必须独立成词：前后不能挨着字母/数字/汉字
 *     （「3s」「ST」「RS」「5G」都不算）
 *   - 不能落在链接里（「https://x.com/s」里的 s 不是卖出）
 *   - 附近得有股票指代（跟弱信号一个规矩）
 */
const SHORT_SELL_RE = /(?<![0-9A-Za-z一-龥])[sS](?![0-9A-Za-z一-龥])/g;

/** 链接片段 —— 里面的字符不算信号。 */
const URL_SPAN_RE = /https?:\/\/[^\s，。；、）)]+/gi;

/**
 * 未来指向词：这些词后面的买卖动作说的是「打算」，不是「已经做了」。
 *
 * 「明日清仓即可」「明天买入 600519」—— 都是计划。
 * 「今天买入北方华创」—— 那是已经成交的动作。
 */
const FUTURE_MARKERS = [
  "明天", "明日", "次日", "后天", "隔夜", "盘前", "今晚", "晚间", "明日竞价", "明早",
];

/** 未来指向词与动作词之间允许隔多少个字符。 */
const FUTURE_WINDOW = 14;

/** 「标的」附近多远以内出现未来指向词也算计划。 */
const TARGET_FUTURE_WINDOW = 20;

/** 面向未来时会被改判成「计划」的强度动作（板级词、仓位状态不算）。 */
const FUTURE_SCOPED_ACTIONS: TradingAction[] = ["buy", "sell"];

const NEGATIONS = [
  "不再买入", "不再卖出", "不再加仓", "不再减仓", "不再买", "不再卖", "不再加", "不再减",
  "没有买入", "没有卖出", "没有加仓", "没有减仓", "没有买", "没有卖", "没有加", "没有减",
  "并未买入", "并未卖出", "未买入", "未卖出", "未加仓", "未减仓",
  "不要买", "不要卖", "不要加", "不要减", "不能买", "不能卖",
  "没买", "没卖", "没加", "没减", "没进", "没上",
  "不加", "不减", "不追", "别追", "别买", "别卖", "勿追", "勿买", "勿加", "勿减",
  "不是买", "不是卖", "没必要买", "没必要卖",
];

const NEGATION_WINDOW = 6;

/**
 * 买卖动作的单字否定前缀。
 *
 * 「不加仓」= 不 + 加仓 —— 否定词里的「加」正好是词「加仓」的一部分，
 * 只看词前 6 个字符只能看到「不」。所以买卖这一类要按单字前缀来判。
 * 仓位那一类不用：「没有仓位」本身就是一个有意义的仓位状态，不是噪音。
 */
const BUY_SELL_NEGATION_PREFIXES = [
  "不再", "没有", "并未", "不要", "不能", "没必要", "不必",
  "不", "没", "别", "勿", "未",
];

const STOCK_NAMES = new Set(stockNames.names ?? []);
const CODE_RE = /\d{6}/;

/** 文本里是否提到过某只股票（6 位代码或股票名）。 */
function mentionsStock(text: string): boolean {
  if (CODE_RE.test(text)) return true;
  for (let len = 4; len >= 2; len -= 1) {
    for (let i = 0; i + len <= text.length; i += 1) {
      if (STOCK_NAMES.has(text.slice(i, i + len))) return true;
    }
  }
  return false;
}

/** 某处附近有没有股票指代。 */
function hasStockNear(text: string, index: number, radius = 16): boolean {
  const from = Math.max(0, index - radius);
  const to = Math.min(text.length, index + radius);
  return mentionsStock(text.slice(from, to));
}

/** 这个位置前面有没有否定词。 */
function isNegated(text: string, index: number, action: TradingAction): boolean {
  const from = Math.max(0, index - NEGATION_WINDOW);
  const window = text.slice(from, index);
  if (NEGATIONS.some((neg) => window.endsWith(neg))) return true;
  if (action === "buy" || action === "sell") {
    if (BUY_SELL_NEGATION_PREFIXES.some((neg) => window.endsWith(neg))) return true;
  }
  return false;
}

interface TermHit {
  start: number;
  end: number;
  action: TradingAction;
  term: string;
  strong: boolean;
  weight: number;
}

/**
 * 附近有没有上下文词（排除命中词自身）。
 *
 * 「这个策略不错」里，「策略」自己不能算自己的上下文 ——
 * 否则它会被判成盘前计划，把盘中闲聊全带偏。
 */
function hasContextNear(
  text: string,
  index: number,
  term: string,
  context: string[],
  radius = CONTEXT_RADIUS,
): boolean {
  const from = Math.max(0, index - radius);
  const to = Math.min(text.length, index + term.length + radius);
  const window = text.slice(from, to);
  const offset = from;

  for (const word of context) {
    let at = window.indexOf(word);
    while (at !== -1) {
      // 跳过命中词自身的那次出现
      if (offset + at !== index) return true;
      at = window.indexOf(word, at + 1);
    }
  }
  return false;
}

/**
 * 日期标记解析：把「11.10」「11月10日」这类写法解析成 (月, 日)。
 */
interface DateMarker {
  month: number;
  day: number;
}

/**
 * 这个日期是不是「即将到来的交易日」。
 *
 * 群里说「11.10 策略」，那个 11.10 指的是下一场要开盘的交易日 ——
 * 11-09 晚上发的，指 11-10；11-10 早上发的，指 11-10。
 *
 * 判定：落在参考日（含）往后 0~3 天内。往前的是回顾，不是计划。
 * 参考日一般是这条消息的发送时间。
 */
export function isUpcomingTradingDay(marker: DateMarker, reference: Date): boolean {
  const bj = new Date(reference.getTime() + 8 * 3600_000);
  const year = bj.getUTCFullYear();
  const today = Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate());

  let target = Date.UTC(year, marker.month - 1, marker.day);
  // 跨年：1 月的日期在 12 月写的消息里，指的是下一年
  if (target < today - 180 * 86400_000) {
    target = Date.UTC(year + 1, marker.month - 1, marker.day);
  }
  const diffDays = Math.round((target - today) / 86400_000);
  return diffDays >= 0 && diffDays <= 3;
}

/** 附近有没有未来指向词。 */
function hasFutureMarkerNear(text: string, index: number, radius: number): boolean {
  const from = Math.max(0, index - radius);
  const to = Math.min(text.length, index + radius);
  const window = text.slice(from, to);
  return FUTURE_MARKERS.some((marker) => window.includes(marker));
}

/** 动作词前面不远处有没有未来指向词（「明日清仓」）。 */
function futureScopeBefore(text: string, index: number): boolean {
  const from = Math.max(0, index - FUTURE_WINDOW);
  const window = text.slice(from, index);
  return FUTURE_MARKERS.some((marker) => window.includes(marker));
}

/**
 * 模式匹配：词表覆盖不到的、更结构化的盘前计划写法。
 *
 * 这些必须先跑 —— 它们比通用词表更具体（「11.10 策略」里的「策略」
 * 不能单独当成计划词，因为它要靠前面的日期）。
 */
function findPatternHits(text: string, reference: Date): TermHit[] {
  const hits: TermHit[] = [];

  // 周几 + 思路/计划 → 盘前计划
  WEEKDAY_PLAN_RE.lastIndex = 0;
  for (const match of text.matchAll(WEEKDAY_PLAN_RE)) {
    const at = match.index ?? 0;
    hits.push({
      start: at,
      end: at + match[0].length,
      action: "plan",
      term: match[0],
      strong: true,
      weight: 1,
    });
  }

  // 周几 + 复盘/回顾 → 复盘
  WEEKDAY_REVIEW_RE.lastIndex = 0;
  for (const match of text.matchAll(WEEKDAY_REVIEW_RE)) {
    const at = match.index ?? 0;
    hits.push({
      start: at,
      end: at + match[0].length,
      action: "review",
      term: match[0],
      strong: true,
      weight: 1,
    });
  }

  // 日期 + 计划词 → 盘前计划（日期必须落在即将到来的交易日）
  DATE_PLAN_RE.lastIndex = 0;
  for (const match of text.matchAll(DATE_PLAN_RE)) {
    const at = match.index ?? 0;
    const month = Number(match[1]);
    const day = Number(match[2]);
    if (!Number.isFinite(month) || !Number.isFinite(day)) continue;
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    if (!isUpcomingTradingDay({ month, day }, reference)) continue;
    // 日期和计划词之间隔太多（比如中间还夹了别的内容）就不算
    const gap = match[0].length - match[1].length - match[2].length - match[3].length;
    if (gap > DATE_PLAN_GAP + 4) continue;
    hits.push({
      start: at,
      end: at + match[0].length,
      action: "plan",
      term: match[0],
      strong: true,
      weight: 1,
    });
  }

  // 加到 X 成 / 进 X% —— 建仓
  for (const re of [ADD_TO_RE, ENTER_POSITION_RE]) {
    re.lastIndex = 0;
    for (const match of text.matchAll(re)) {
      const at = match.index ?? 0;
      hits.push({
        start: at,
        end: at + match[0].length,
        action: "buy",
        term: match[0],
        strong: true,
        weight: 1,
      });
    }
  }

  // 「标的：」→ 盘前计划的清单头
  TARGET_COLON_RE.lastIndex = 0;
  for (const match of text.matchAll(TARGET_COLON_RE)) {
    const at = match.index ?? 0;
    hits.push({
      start: at,
      end: at + match[0].length,
      action: "plan",
      term: "标的",
      strong: true,
      weight: 1,
    });
  }

  // 单独一个「标的」，附近有未来指向词也算
  {
    let from = 0;
    for (;;) {
      const at = text.indexOf("标的", from);
      if (at === -1) break;
      from = at + 1;
      if (hits.some((hit) => hit.start <= at && at < hit.end)) continue;
      if (!hasFutureMarkerNear(text, at, TARGET_FUTURE_WINDOW)) continue;
      hits.push({
        start: at,
        end: at + 2,
        action: "plan",
        term: "标的",
        strong: true,
        weight: 0.95,
      });
    }
  }

  // 单独一个「s」= 卖 ——「龙江交通，5.12 s」
  {
    const urlSpans: Array<[number, number]> = [];
    URL_SPAN_RE.lastIndex = 0;
    for (const match of text.matchAll(URL_SPAN_RE)) {
      const at = match.index ?? 0;
      urlSpans.push([at, at + match[0].length]);
    }
    SHORT_SELL_RE.lastIndex = 0;
    for (const match of text.matchAll(SHORT_SELL_RE)) {
      const at = match.index ?? 0;
      // 链接里的 s 不算
      if (urlSpans.some(([start, end]) => at >= start && at < end)) continue;
      // 附近得有股票指代
      if (!hasStockNear(text, at)) continue;
      hits.push({
        start: at,
        end: at + 1,
        action: "sell",
        term: "s",
        strong: true,
        weight: 1,
      });
    }
  }

  return hits.sort((a, b) => a.start - b.start);
}

/**
 * 找出文本里所有交易信号词。
 * 长词优先，避免「加仓」被拆成「加」。
 */
function findTermHits(text: string, reference: Date): TermHit[] {
  const terms: Array<{
    action: TradingAction;
    term: string;
    strong: boolean;
    weight: number;
    context?: string[];
  }> = [
    ...Object.keys(TERM_WEIGHTS).map((term) => ({
      action: TERM_ACTIONS[term] ?? "position",
      term,
      strong: true,
      weight: TERM_WEIGHTS[term] ?? 0.7,
    })),
    ...Object.keys(REVIEW_TERMS).map((term) => ({
      action: "review" as TradingAction,
      term,
      strong: true,
      weight: REVIEW_TERMS[term],
    })),
    ...Object.keys(PLAN_TERMS).map((term) => ({
      action: "plan" as TradingAction,
      term,
      strong: true,
      weight: PLAN_TERMS[term],
    })),
    ...WEAK_TERMS.map(([action, term]) => ({
      action,
      term,
      strong: false,
      weight: WEAK_WEIGHT,
    })),
    ...CONTEXTUAL_TERMS.map(({ term, action, context, weight }) => ({
      action,
      term,
      strong: false,
      weight,
      context,
    })),
  ].sort((a, b) => b.term.length - a.term.length);

  const taken = new Array<boolean>(text.length).fill(false);
  const hits: TermHit[] = [];

  // 模式匹配先跑 —— 更具体的写法优先占位，通用词表不能让它们拆开。
  for (const hit of findPatternHits(text, reference)) {
    let free = true;
    for (let i = hit.start; i < hit.end; i += 1) {
      if (taken[i]) {
        free = false;
        break;
      }
    }
    if (!free) continue;
    for (let i = hit.start; i < hit.end; i += 1) taken[i] = true;
    hits.push(hit);
  }

  for (const { action, term, strong, weight, context } of terms) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(term, from);
      if (at === -1) break;
      from = at + 1;
      if (taken[at]) continue;
      let free = true;
      for (let i = at; i < at + term.length; i += 1) {
        if (taken[i]) {
          free = false;
          break;
        }
      }
      if (!free) continue;
      if (isNegated(text, at, action)) continue;
      if (!strong) {
        if (context) {
          // 上下文词：附近必须有计划/复盘类的词
          if (!hasContextNear(text, at, term, context)) continue;
        } else if (!hasStockNear(text, at)) {
          // 弱信号：附近必须有股票指代
          continue;
        }
      }
      for (let i = at; i < at + term.length; i += 1) taken[i] = true;

      // 「明日清仓」「明天买入」—— 说的是打算做，不是已经做了。
      // 强度动作（买卖）在未来指向词面前改判成盘前计划。
      const rescoped =
        strong &&
        FUTURE_SCOPED_ACTIONS.includes(action) &&
        futureScopeBefore(text, at)
          ? { action: "plan" as TradingAction, weight: 1 }
          : { action, weight };

      hits.push({
        start: at,
        end: at + term.length,
        action: rescoped.action,
        term,
        strong,
        weight: rescoped.weight,
      });
    }
  }

  return hits.sort((a, b) => a.start - b.start);
}

/** 识别时的上下文：参考时间决定「即将到来的交易日」怎么算。 */
export interface SignalContext {
  /** 参考时间，默认取当前时间。传消息的发送时间更准。 */
  reference?: Date;
}

/**
 * 判断一条消息里有没有交易信号。
 * 返回 null 表示没有（或者弱到可以忽略）。
 */
export function detectTradingSignals(
  rawText: string,
  ctx: SignalContext = {},
): TradingSignal | null {
  const text = normalizeHtmlWhitespace(rawText ?? "");
  if (!text) return null;

  // 研报优先 —— 研报里也会写「买入评级」「目标价」「维持买入」，
  // 但它是一份文档，不是交易动作，更不是盘前计划。
  // 认出是研报就直接归研报，不再往下判买卖/计划。
  const research = detectResearchReport(text);
  if (research) {
    return {
      action: "research",
      matched: research.matched,
      confidence: research.confidence,
    };
  }

  const hits = findTermHits(text, ctx.reference ?? new Date());
  if (hits.length === 0) return null;

  const scores = new Map<TradingAction, number>();
  const matchedByAction = new Map<TradingAction, string[]>();

  for (const hit of hits) {
    scores.set(hit.action, (scores.get(hit.action) ?? 0) + hit.weight);
    const list = matchedByAction.get(hit.action) ?? [];
    if (!list.includes(hit.term)) list.push(hit.term);
    matchedByAction.set(hit.action, list);
  }

  // 复盘 / 盘前计划压过盘中买卖动作。
  //
  // 「明日思路：明天低吸 600519」说的是计划，不是今天的操作 ——
  // 判成买入会让人以为已经成交。所以这一类一旦命中就优先。
  const reviewScore = scores.get("review") ?? 0;
  const planScore = scores.get("plan") ?? 0;
  if (reviewScore + planScore > 0) {
    const action: TradingAction = reviewScore >= planScore ? "review" : "plan";
    const total = reviewScore + planScore;
    return {
      action,
      matched: matchedByAction.get(action) ?? [],
      confidence: Math.round(Math.min(1, total / 1.6) * 100) / 100,
    };
  }

  let best: TradingAction | null = null;
  let bestScore = 0;
  for (const [action, score] of scores) {
    if (score > bestScore) {
      best = action;
      bestScore = score;
    }
  }
  if (!best) return null;

  // 置信度：单个明确动作(1.0) -> 0.625；单个弱信号(0.75) -> 0.47；
  // 两个动作 -> 1.0。低于 0.4 视为噪音。
  const confidence = Math.min(1, bestScore / 1.6);
  if (confidence < 0.4) return null;

  return {
    action: best,
    matched: matchedByAction.get(best) ?? [],
    confidence: Math.round(confidence * 100) / 100,
  };
}

/**
 * 需要高亮的片段。只保留"主信号"那个类别的词，
 * 否则一条消息会被四种颜色刷满，反而看不清重点。
 */
export function findTradingHighlightRanges(
  rawText: string,
  ctx: SignalContext = {},
): {
  ranges: TradingHighlightRange[];
  signal: TradingSignal | null;
} {
  const text = normalizeHtmlWhitespace(rawText ?? "");
  const reference = ctx.reference ?? new Date();
  const signal = detectTradingSignals(rawText, { reference });
  if (!signal) return { ranges: [], signal: null };

  const hits = findTermHits(text, reference);
  // 复盘 / 盘前计划这一档，两个子类别一起高亮 ——
  // 一条消息里「复盘」和「明日思路」经常同时出现，分开高亮反而割裂。
  const keep = isPlanAction(signal.action)
    ? (hit: TermHit) => isPlanAction(hit.action)
    : (hit: TermHit) => hit.action === signal.action;

  return {
    ranges: hits
      .filter(keep)
      .map((hit) => ({ start: hit.start, end: hit.end, action: hit.action })),
    signal,
  };
}

/** 是否属于"买卖操作"（只有买入/卖出进这一栏）。 */
export function isTradeAction(action: TradingAction): boolean {
  return action === "buy" || action === "sell";
}
