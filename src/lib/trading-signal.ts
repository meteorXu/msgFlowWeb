import {
  findStockInText,
  findStockMentionsInText,
  hasStockReference,
} from "@/lib/stock-names";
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
  | "research"
  /** 个人经验 —— 可复用的方法/心得，不是当日成交 */
  | "experience";

export const TRADING_ACTION_LABELS: Record<TradingAction, string> = {
  buy: "买入",
  sell: "卖出",
  watch: "关注",
  position: "仓位",
  board: "板异动",
  review: "复盘",
  plan: "盘前计划",
  research: "研报",
  experience: "个人经验",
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
  /** 产出这条判定的规则版本，见 SIGNAL_RULE_VERSION */
  ruleVersion: string;
}

export interface TradingHighlightRange {
  start: number;
  end: number;
  action: TradingAction;
}

/** A concrete buy/sell word tied to its source span. */
export interface TradeActionHit {
  start: number;
  end: number;
  action: "buy" | "sell";
  term: string;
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
  // 「买一笔/买一点/买一些」：带量词的买入，群里常这么说（2026-12-16「买一笔：康力源」漏判）
  买一笔: 1, 买一点: 1, 买一些: 1, 买一回: 1,
  加仓: 1, 上车: 1, 入场: 1, 建仓: 1, 抄底: 1, 低吸: 1,
  埋伏: 1, 潜伏: 1, 抢筹: 1, 吸筹: 1, 拿住: 1, 捂住: 1, 接回: 1, 开了: 1, 开仓: 1, 去了: 1, 切了: 1, 切换: 1,
  // 半路 = 半路买入（涨了一段才上车）
  半路: 1, 半路买入: 1, 半路加仓: 1,
  // 卖出侧
  卖出: 1, 卖掉: 1, 卖了: 1, 再卖: 1, 减仓: 1, 清仓: 1, 出手: 1, 离场: 1, 放弃了: 1,
  下车: 1, 兑现: 1, 落袋: 1, 止盈: 1, 减掉: 1, 减一点: 1, 卖掉一半: 1,
  // 「卖一笔/卖一点/卖一些」：带量词的卖出
  板卖完: 1, 涨停卖完: 1, 全部卖完: 1,
  卖一笔: 1, 卖一点: 1, 卖一些: 1,
  // 减一半 —— "乐鑫科技减一半"（2026-11-10 09:33）
  减一半: 1, 减了一半: 1, 减半: 1,
  // 卖出口语（2026-11-19 审计：这些说法在盘前计划里大量出现）
  割肉: 1, 割了: 1, 出掉: 1, 清了: 1, 清掉: 1, 走了: 1,
  // 「明天全剁完」「抓紧剁蛋跑路」—— 群里的卖出口语
  剁完: 1, 全剁: 1, 剁掉: 1, 剁了: 1, 剁蛋: 1,
  // 取关 = 全部卖出（这个说法只在"清仓"时用）
  取关: 1, 取关走人: 1,
  // 吸了 / 回补 —— 建仓的另外几种说法（2026-11-10 09:50「吸了一点点隧原科技」）
  吸了: 1, 回补: 1,
  // 买点 —— "这里有个买点"就是在说买
  买点: 0.9,
  // 短线关注 —— 群里的说法是"我短线做它"，按买入算（2026-11-05 09:42）
  短线关注: 0.9,
  // 关注度变化
  降低关注: 0.9, 降低关注度: 0.9, 减少关注: 0.9, 取消关注: 0.9,
  // 祈使式「值得关注」才是关注动作；裸「关注」太泛（「引发关注」「关注度」）
  先关注: 0.9, 关注一下: 0.9, 关注下: 0.9, 可以关注: 0.9,
  建议关注: 0.9, 重点关注: 0.9, 值得关注: 0.9, 保持关注: 0.9, 加关注: 0.9,
  // 「暂时观察」「继续观察」= 观察动作
  暂时观察: 0.9, 继续观察: 0.9, 观察为主: 0.9,
  // 仓位状态
  仓位: 0.7, 持仓: 0.7, 底仓: 0.7, 半仓: 0.7, 满仓: 0.7, 空仓: 0.7,
  重仓: 0.7, 轻仓: 0.7, 成本价: 0.7, 均价: 0.7, 套牢: 0.7,
  // 「我还拿」「继续拿」—— 持仓声明，不是新下单
  还拿: 0.7, 还拿着: 0.7, 继续拿: 0.7,
  // 板级异动
  // 「一层/二层/三层」不在这里 —— 研报里的「炒的第一层逻辑」会被误当成板级异动
  首板: 0.7, 二板: 0.7, 三板: 0.7, 连板: 0.7, 晋级: 0.7,
  顶一字: 0.7, 一字板: 0.7, 开板: 0.7,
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
  买一笔: "buy", 买一点: "buy", 买一些: "buy", 买一回: "buy",
  加仓: "buy", 上车: "buy", 入场: "buy", 建仓: "buy", 抄底: "buy", 低吸: "buy",
  埋伏: "buy", 潜伏: "buy", 抢筹: "buy", 吸筹: "buy", 拿住: "buy", 捂住: "buy",
  接回: "buy", 开了: "buy", 开仓: "buy", 去了: "buy", 切了: "buy", 切换: "buy",
  // 半路 = 半路买入（涨了一段才上车）
  半路: "buy", 半路买入: "buy", 半路加仓: "buy",
  卖出: "sell", 卖掉: "sell", 卖了: "sell", 再卖: "sell", 减仓: "sell", 清仓: "sell", 放弃了: "sell",
  出手: "sell", 离场: "sell", 下车: "sell", 兑现: "sell", 落袋: "sell", 止盈: "sell",
  减掉: "sell", 减一点: "sell", 卖掉一半: "sell",
  板卖完: "sell", 涨停卖完: "sell", 全部卖完: "sell",
  卖一笔: "sell", 卖一点: "sell", 卖一些: "sell",
  减一半: "sell", 减了一半: "sell", 减半: "sell",
  // 卖出口语
  割肉: "sell", 割了: "sell", 出掉: "sell", 清了: "sell", 清掉: "sell", 走了: "sell",
  剁完: "sell", 全剁: "sell", 剁掉: "sell", 剁了: "sell", 剁蛋: "sell",
  // 取关 = 全部卖出（这个说法只在清仓时用）
  取关: "sell", 取关走人: "sell",
  // 吸了 / 回补 / 买点 / 短线关注 —— 买入方向
  吸了: "buy", 回补: "buy", 买点: "buy", 短线关注: "buy",
  降低关注: "watch", 降低关注度: "watch", 减少关注: "watch", 取消关注: "watch",
  暂时观察: "watch", 继续观察: "watch", 观察为主: "watch",
  先关注: "watch", 关注一下: "watch", 关注下: "watch", 可以关注: "watch",
  建议关注: "watch", 重点关注: "watch", 值得关注: "watch", 保持关注: "watch", 加关注: "watch",
  关注: "watch",
  仓位: "position", 持仓: "position", 底仓: "position", 半仓: "position",
  满仓: "position", 空仓: "position", 重仓: "position", 轻仓: "position",
  成本价: "position", 均价: "position", 套牢: "position",
  还拿: "position", 还拿着: "position", 继续拿: "position",
  首板: "board", 二板: "board", 三板: "board", 连板: "board", 晋级: "board",
  顶一字: "board", 一字板: "board", 开板: "board",
  打板: "board", 接力: "board", 封板: "board", 炸板: "board", 撬板: "board",
  // 翘跌停 = 跌停价买入
  翘跌停: "buy", 跌停翘: "buy", 翘了跌停: "buy", 跌停撬开: "buy", 撬跌停: "buy",
  // 回板要了 = 回封涨停时买入（涨停价成交）
  回板: "buy", 回封买入: "buy",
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

/** 新闻/快讯语境 —— 这类文本里的「投资建议」是报道内容，不是研报。 */
const NEWS_CONTEXT_MARKERS = [
  "快讯", "记者", "电讯", "播报", "每日经济新闻", "每经", "新华社", "央视",
  "报道", "新闻", "财联社", "证券时报", "中国证券报", "讯，",
  "薪酬", "岗位", "招聘", "薪资涨幅",
];

/** 一档词里也有强弱之分：这两个单独出现不足以定性为研报。 */
const RESEARCH_WEAK_TIER1 = ["投资建议", "电话会"];

// Sell-side distribution language is itself a strong document signal.
const RESEARCH_SELL_SIDE_INBOX = '卖方私信';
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
  /【[^】]{0,24}(?:证券|研究所|研究院|团队|工作室|分析师|投研|组|商学社|纺服|医药|计算机|互联网|新零售|通信|电子|食品|机械|化工|军工|地产|农业|银行|非银|传媒|有色|煤炭|汽车|家电|零售|电子|社服|纺服|电新|新能源|宏观)】/;

/** 券商简称出现在【】里。 */
/**
 * Sell-side document structure. A lone investment-advice label may be a chat
 * disclaimer; an analyst licence number, a paired research-section layout, or
 * a team contact signature is much stronger evidence.
 */
const RESEARCH_ANALYST_ID_RE = /(?:SAC|执业编号|证书编号)\s*[：:]\s*[A-Z0-9]{6,20}/i;
const RESEARCH_CONTACT_RE = /(?:欢迎联系|请联系)[^。\n]{0,60}(?:团队|分析师|SAC|执业编号)/i;

/**
 * Sell-side report titles have a stable document shape: an institution or
 * team heading followed by a title, often separated by an em dash, or an
 * attached PDF named after the report. These are genre evidence, not action
 * words; they must win before a body label such as "标的：" is treated as a plan.
 */
const RESEARCH_DASHED_TITLE_RE =
  /^[^\n—–]{1,24}[—–]{2}[^\n—–]{2,100}(?:[—–]{2}[^\n]{2,160})?$/;
const RESEARCH_PDF_TITLE_RE = /\.pdf(?:\s*[?？])?\s*$/i;
const RESEARCH_BROKER_HEADING_RE = new RegExp(
  String.raw`^(?:【)?(?:${BROKER_NAMES.join("|")})(?:[^】\n]{0,32}】)?[^\n]{0,100}?(?:调研要点|调研纪要|点评|深度报告|跟踪|展望|纪要|周报|月报|速览)`,
);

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

  const firstLine = text.split("\n").find((line) => line.trim())?.trim() ?? "";
  const dashedTitle = RESEARCH_DASHED_TITLE_RE.test(firstLine);
  const pdfTitle = RESEARCH_PDF_TITLE_RE.test(firstLine);
  const brokerHeading = RESEARCH_BROKER_HEADING_RE.test(firstLine);
  if (dashedTitle) matched.push("机构研究报告标题");
  if (pdfTitle) matched.push("研报 PDF 附件");
  if (brokerHeading) matched.push("券商团队研究标题");

  const analystId = text.match(RESEARCH_ANALYST_ID_RE)?.[0];
  const contact = text.match(RESEARCH_CONTACT_RE)?.[0];
  const hasReportSections = text.includes('投资建议') && text.includes('风险提示');
  if (analystId) matched.push(analystId);
  if (hasReportSections) matched.push('投资建议+风险提示');
  if (contact) matched.push(contact);

  const tier1 = [
    ...RESEARCH_TIER1_TERMS.filter((term) => text.includes(term)),
    ...RESEARCH_COLUMN_MARKERS.filter((term) => text.includes(term)),
  ];
  if (text.includes(RESEARCH_SELL_SIDE_INBOX)) tier1.push(RESEARCH_SELL_SIDE_INBOX);
  // 「电话会」单独出现是闲聊（"电话会上说的"），必须跟纪要/交流/机构同现
  if (
    text.includes("电话会") &&
    ["纪要", "交流", "机构", "专家", "录音", "参会", "邀请"].some((w) => text.includes(w))
  ) {
    tier1.push("电话会");
  }
  // 「深度」只有成词（深度报告/深度研究/深度覆盖/深度研报）才算研报
  const depthWord = ["深度报告", "深度研究", "深度覆盖", "深度研报", "深度分析"].find((w) =>
    text.includes(w),
  );
  if (depthWord) tier1.push(depthWord);

  const tier2 = RESEARCH_TIER2_TERMS.filter((term) => text.includes(term));
  matched.push(...tier1, ...tier2);

  const hasStructure = Boolean(
    bracket ||
    broker ||
    analystId ||
    contact ||
    hasReportSections ||
    dashedTitle ||
    pdfTitle ||
    brokerHeading,
  );
  // 新闻/快讯语境：只有「投资建议」「电话会」这类弱词不算研报，
  // 必须有券商结构或强一档词（盈利预测/目标价/评级/纪要…）。
  const isNews = NEWS_CONTEXT_MARKERS.some((marker) => text.includes(marker));
  const weakTier1 = tier1.filter((term) => RESEARCH_WEAK_TIER1.includes(term));
  const strongTier1 = tier1.filter((term) => !RESEARCH_WEAK_TIER1.includes(term));

  if (!hasStructure && strongTier1.length === 0 && tier2.length < 2) return null;
  if (isNews && !hasStructure && strongTier1.length === 0) return null;
  // 一个结构特征或一个强一档词就够确信；其余按加分算
  const confidence = hasStructure || strongTier1.length > 0 ? 1 : 0.7;
  void weakTier1;
  return { matched: Array.from(new Set(matched)), confidence };
}

/**
 * 「加关注」只有独立出现时才是关注动作。
 *
 * 2026-11-21 全量复核：词表里的「加关注」是子串匹配，
 * 「追加关注」「增加关注」「更加关注」「持续关注」都会被它命中，
 * 全量 8+38+38+261 条里大量是「追加关注度」「更加关注业绩确定性」这种关注度描述，
 * 判成买入会把 KOL 的"观察"当成"已经下单"。
 * 只按左侧字符挡复合词，不整条丢弃 —— 「建议先加关注这个」仍然算。
 */
const JIAGUANZHU_PREFIX_BLOCKERS = "追增更续多再添越尤常并叠";

function isJiaguanzhuInsideCompound(text: string, at: number): boolean {
  if (at <= 0) return false;
  return JIAGUANZHU_PREFIX_BLOCKERS.includes(text[at - 1]);
}

/** 弱信号：单字，必须附近有股票指代才算数。 */
const WEAK_TERMS: Array<[TradingAction, string]> = [
  ["buy", "加"],
  ["sell", "减"],
  // 「去了蘅东光」= 仓位/钱流向了这只票（买入），群里「我去了X」的说法。
  // 弱信号：必须紧邻股票指代，避免「他去了北京」「我去了趟医院」误判。
  ["buy", "去了"],
  ["buy", "去了点"],
  ["buy", "去了些"],
  ["buy", "去了笔"],
];

const WEAK_WEIGHT = 0.75;

/**
 * 单字「加 / 减」被复合词吞掉的干扰词。
 *
 * 2026-11-20 全量实测（286,594 条消息、108 个频道）：
 * 命中单字「加/减」的消息 1,812 条，其中 983 条（54.2%）的「加/减」
 * 只是别的词的一部分，不是买卖动作。频次最高的是
 * 加速 140、加息 125、加强 103、加入 88、加油 61、增加 52、加快 50，
 * 以及 叠加 36、减少 35、减法 33、添加 28、加法 26、加码 24、加大 23、
 * 减持 20、加剧 19、追加 16、加工 16、减速 11、加值 10、加州 9。
 *
 * 只屏蔽「命中位置落在这个词内部」的情况，不整条消息一刀切 ——
 * 「混天绫今日调仓…继续加大光」里的「加大」后面还用「光」当标的，
 * 同一条消息里真正的「加仓」动作不能被这条规则连坐。
 */
const WEAK_TERM_COMPOUNDS: string[] = [
  // 加
  "加速", "加息", "加油", "加强", "加快", "加入", "加密", "加工", "加坡", "加值", "加州", "加蛋", "加盟", "加征", "加权", "加班", "加薪", "附加", "叠加", "追加", "添加", "增加", "加自选", "加好友", "加拿大", "加码", "加大", "加法",
  // 减
  "减少", "减持", "减法", "减值", "减肥", "减重", "减速", "减弱", "减轻", "减亏", "减产", "减缓", "减量", "减员", "减负", "递减", "减免",
];
const WEAK_TERM_COMPOUNDS_EXTRA: string[] = [
  // 2026-11-21 全量复核新增：出现频次高、全部是名词/短语的一部分
  "加上", "加总", "加倍", "加税", "关税", "加注", "加装", "加严", "加固", "加剧", "加霜", "加价", "加持", "加利", "加勒", "加害", "加害", "加长",
  // 2026-11-21 二轮：人名/新闻里的「加」
  "参加", "加餐",
  "减配", "减税", "减损", "减记", "减淡", "加码",
  // 2026-11-21：「交易员削减押注」「削减 eSSD 订单」不是减仓
  "削减",
  // 2026-11-25：「力量衰减了」「衰减率」里的「减」是名词的一部分
  "衰减", "衰减率", "衰减幅度", "衰减期",
  // 2026-11-25：「今天加满班了」—— 排班/加班，不是加仓
  "加满班", "加班",
];

/**
 * 命中位置是不是落在某个干扰复合词内部。
 *
 * 判的是「覆盖」而不是「包含」：
 * 「减少」里第一个字是「减」→ 覆盖，屏蔽；
 * 「调减仓」里的「减」→ 不属于任何干扰词，保留。
 */
/** 「连加三次息」「加两次息」—— 说的是加息次数，不是加仓。 */
const RATE_HIKE_TAIL_RE = /^[一二三四五六七八九十两\d]+\s*次\s*(?:息|加息|利率|基点|bp)/;

function isWeakTermCompound(text: string, index: number): boolean {
  if (text[index] === "加" && (text[index - 1] === "连" || RATE_HIKE_TAIL_RE.test(text.slice(index + 1)))) {
    return true;
  }
  const ch = text[index];
  for (const compound of [...WEAK_TERM_COMPOUNDS, ...WEAK_TERM_COMPOUNDS_EXTRA]) {
    const at = compound.indexOf(ch);
    if (at < 0) continue;
    const start = index - at;
    if (start < 0) continue;
    if (text.startsWith(compound, start)) return true;
  }
  return false;
}

/**
 * 弱单字「加 / 减」的**直接证据**。
 *
 * 2026-11-21 全量复核：去掉复合词之后，仍有 786 条「加/减」被当成买卖。
 * 逐条看过之后，噪音的形态很一致 —— 这个字跟标的、数量、价位都没有关系：
 *   `MLCC 加电感`、`一个新公司比三大车企加起来还大`、`加个机器人`、
 *   `大基金减持 都减完了`、`加名权代码 持仓占比`。
 * 而真信号的形态也很一致，字的前后一定挨着一个「抓手」：
 *   `加了点天孚`、`芯原股份我减的只剩0.5`、`-14.5%加中石`、`跌停板加海洋`、`加 600519`。
 *
 * 所以弱字不再只看「同句有没有股票」，而是要求**紧邻证据**：
 * 数量后缀 / 仓位后缀 / 股票名 / 涨跌幅价位 / 句读收尾。
 * 强动作（买入、加仓、清仓…）不走这条 —— 它们本身已经足够明确。
 */
const WEAK_EVIDENCE_TAIL =
  /^[\s]*(?:的?\s*(?:只)?剩|点|些|笔|仓|成|手|份|股|层|万|亿|%|％|[0-9０-９]|[一二三四五六七八九十两半]|一半|一下|一点|一次|一些|一笔|倍|块|元|回|至)/;

/** 弱字后面紧跟着句读/结尾 —— 「加，」「减。」这种单字指令。 */
const WEAK_EVIDENCE_TAIL_END = /^[\s]*(?:[\s，,。.；;！!？?、:：\n\r)）】\]》]|$)/;

/** 弱字前面是涨跌幅或价位 —— 「-14.5%加中石」「4个点减珍宝」。 */
/**
 * 「减半」在描述数据/工期/用量时不是卖出。
 *
 * 「建设期从4~5年缩短至2年，减半以上」「DRAM 用量减半」—— 主语不是本人的持仓。
 * 只有紧挨着量词/标的的「减半」（「华正新C减半」「减半仓」）才算卖出。
 */
const HALF_REDUCTION_METRIC_BEFORE =
  /(?:工期|建设期|用量|产能|规模|预算|时间|周期|成本|价格|幅度|数量|份额|占比|库存|营收|利润|订单|金额|投入|支出)\s*$/;
const HALF_REDUCTION_METRIC_AFTER = /^\s*(?:以上|左右|多|不止|甚至)/;

const WEAK_EVIDENCE_PRICE_BEFORE = /[-+]?\d+(?:\.\d+)?\s*(?:[%％]|个点|块|元)\s*$/;

/** 这段文字的开头有没有股票名（取最长命中）。 */
function stockAtStart(text: string): boolean {
  const head = text.replace(/^\s+/, "").slice(0, 6);
  for (let len = Math.min(4, head.length); len >= 2; len -= 1) {
    if (findStockInText(head.slice(0, len))) return true;
  }
  return false;
}

/** 这段文字的结尾有没有股票名。 */
function stockAtEnd(text: string): boolean {
  for (let len = Math.min(4, text.length); len >= 2; len -= 1) {
    if (findStockInText(text.slice(text.length - len))) return true;
  }
  return false;
}

/**
 * 这个位置的弱单字，有没有「确实是本人在加减仓」的紧邻证据。
 */
/** 「减半」说的是数据/工期/用量，不是减仓。 */
function isMetricHalfReduction(text: string, at: number, term: string): boolean {
  if (term !== "减") return false;
  const after = text.slice(at + 1);
  if (!/^\s*[半]/.test(after)) return false;
  const label = text.slice(Math.max(0, at - 12), at);
  return (
    HALF_REDUCTION_METRIC_BEFORE.test(label) ||
    HALF_REDUCTION_METRIC_AFTER.test(after.slice(after.indexOf("半") + 1))
  );
}

function hasWeakActionEvidence(text: string, at: number, term: string): boolean {
  if (isMetricHalfReduction(text, at, term)) return false;
  // 「我减了」「我加了」—— 紧挨着第一人称也构成断言证据。
  // 「了」本身只是体标记，不能作为数量证据，所以不能放回 WEAK_EVIDENCE_TAIL。
  // 命中位置正好在句首（at === 0）时没有前文，前面就是「我」也认。
  const before = text.slice(Math.max(0, at - 4), at);
  if (at === 0 ? /^我\s*$/.test(before) : /(?:^|[\s，,。；;！!？?、:：])我\s*$/.test(before)) {
    return true;
  }
  const after = text.slice(at + term.length);
  // 「加个机器人」「加个自选」—— 「个」是量词，说的是加一个东西，不是加仓。
  // 这里不能靠「机器人」这个股票简称兜底（它确实是 300024 的简称），
  // 否则「加个机器人」会被当成买入 300024。
  if (/^\s*个/.test(after)) return false;
  if (WEAK_EVIDENCE_TAIL.test(after)) return true;
  if (WEAK_EVIDENCE_TAIL_END.test(after)) return true;
  if (stockAtStart(after)) return true;
  if (stockAtEnd(text.slice(Math.max(0, at - 6), at))) return true;
  if (WEAK_EVIDENCE_PRICE_BEFORE.test(text.slice(Math.max(0, at - 12), at))) return true;
  return false;
}

/**
 * 个人经验 —— 可复用的方法/心得/教训，不是当日的成交。
 *
 * 2026-11-21 盲标 160 条里，experience 是召回率 0% 的一类（19 条全丢）。
 * 共同形态很清楚：讲的是「以后遇到这种情况该怎么做」，
 * 「我一般…」「教了800次」「给大家总结一下」「下次还是」「盲猜」「铁律」。
 */
const EXPERIENCE_MARKERS: string[] = [
  "我一般", "我通常", "我的经验", "个人的经验", "个人经验", "经验教训", "经验之谈",
  "总结出", "总结就是", "我自己总结", "复盘下来",
  "教了", "我讲过", "我说的",
  "学会这个", "学会方法", "这个方法", "这套方法", "方法论", "心法", "铁律",
  "口诀", "盲猜", "下次还是", "次次都", "规律就是",
  "记住", "牢记", "血的教训", "交学费", "不要犯", "别再", "以后别再",
];

/** 单独的「总结一下」经常只是行情播报；必须同时有可复用的方法/规则，才算个人经验。 */
const EXPERIENCE_SUMMARY_MARKERS: string[] = ["给大家总结", "总结一下"];

const EXPERIENCE_INSTRUCTION_MARKERS: string[] = [
  "以后", "下次", "方法", "规律", "节点", "铁律", "学会", "别再",
  "记住", "注意", "处理", "应对", "仓位管理", "经验", "教训",
];

/** 「仓位管理」是经验，不是仓位状态。 */
const POSITION_DOCTRINE_TERMS: string[] = [
  "仓位管理", "管理仓位", "仓位控制", "控制仓位", "仓位纪律", "仓位分配",
];

/** 「能看到/显示我持仓」是在描述界面可见性，不是在声明真实仓位。 */
const POSITION_VISIBILITY_PHRASES: string[] = [
  "能看到我持仓", "看到我持仓", "显示我持仓", "看得到我持仓",
];

/** 这些卖出口语本身就是明确动作，不受未来时态或“必须有股票名”的约束。 */
const SELL_COLLOQUIAL_TERMS: string[] = ["剁完", "全剁", "剁掉", "剁了", "剁蛋"];

/**
 * 找出可复用的经验证据。
 *
 * “总结一下”单独出现通常只是行情播报，必须同时出现教学方法、规则或应对方式；
 * “仓位管理”以及“我一般……”这类直接表述本身已经足够明确。
 */
function findExperienceEvidence(text: string): string[] {
  const matched = [
    ...EXPERIENCE_MARKERS.filter((marker) => text.includes(marker)),
    ...POSITION_DOCTRINE_TERMS.filter((marker) => text.includes(marker)),
    ...findStructuredExperienceEvidence(text),
  ];
  const summaries = EXPERIENCE_SUMMARY_MARKERS.filter((marker) => text.includes(marker));
  const hasInstruction = EXPERIENCE_INSTRUCTION_MARKERS.some((marker) => text.includes(marker));
  if (summaries.length > 0 && hasInstruction) matched.push(...summaries);
  return Array.from(new Set(matched)).filter((evidence) => {
    let offset = 0;
    let seen = false;
    while (offset < text.length) {
      const index = text.indexOf(evidence, offset);
      if (index < 0) return !seen;
      seen = true;
      if (!isQuestionClauseAt(text, index)) return true;
      offset = index + evidence.length;
    }
    return !seen;
  });
}

/**
 * Structural experience evidence: a reusable method can be expressed without
 * first-person slogans. Examples are a level/price followed by an action, or
 * the paired rhythm "冲高卖点 / 分歧低吸". These are methods, not an assertion
 * that the KOL bought or sold a specific stock today.
 */
function findStructuredExperienceEvidence(text: string): string[] {
  const matched: string[] = [];
  const technicalMethod =
    /(?:回踩|跌到|跌破|站上|突破|守住|靠近|压力位|支撑位)[^。\n；;]{0,30}(?:[0-9]+(?:\.[0-9]+)?|[一二三四五六七八九十]{1,3}日(?:均线|线)?)[^。\n；;]{0,30}(?:加仓|减仓|买入|卖出|低吸|取关|加|减)/;
  const rhythmSell =
    /(?:冲高|拉高|高潮|一致|亢奋)[^。\n；;]{0,24}(?:卖点|卖出|减仓|兑现|落袋|止盈|卸货)/;
  const rhythmBuy =
    /(?:分歧|回踩|恐慌|急跌|冰点|调整)[^。\n；;]{0,24}(?:低吸|买点|买入|加仓|上车|接回)/;
  const methodPoint =
    /(?:这里|这个位置|当前位置|该位置|水下|这种|这类|短线票|题材票|强势票|弱势票|高位票)[^。\n；;]{0,24}(?:都是|就是|又是个|也是个|也是|属于|适合作为|适合当作)[^。\n；;]{0,8}(?:低吸点|买点|离场点|卖出点|减仓点|止盈点|止损点|卖点)/;
  const standalonePoint =
    /(?:至少|至少也|本来|通常|一般|原则上|正常)[^。\n；;]{0,8}(?:是|属于|作为|当作)[^。\n；;]{0,8}(?:低吸点|买点|离场点|卖出点|减仓点|止盈点|止损点|卖点)/;
  const conditionalMethod =
    /(?:如果|若|一旦|跌破|遇阻|冲高)[^。\n；;]{0,35}(?:止盈|止损|减仓|离场|低吸|接回)[^。\n；;]{0,18}(?:策略|原则|方法|体系|纪律|处理|自洽)/;
  const actionAsMethod =
    /(?:止盈|止损|减仓|离场|低吸|接回)[^。\n；;]{0,10}(?:的话|的时候|时)[^。\n；;]{0,24}(?:策略|原则|方法|体系|纪律|处理|自洽|适当)/;
  const methodByRule =
    /(?:按|按照)[^。\n；;]{0,18}(?:止盈|止损|减仓|离场|低吸|接回)/;
  const explicitNoTradeMethod =
    /(?:暂时不|暂不|不要|不打算|不考虑)[^。\n；;]{0,12}(?:减仓|止盈|止损|低吸|卖出|买入)(?:[^。\n；;]{0,12}(?:操作|动作|相关))?/;
  const reclaimFailureMethod =
    /(?:收不回来|站不回去|守不住|上不去|突破不了)[^。\n；;]{0,18}(?:继续)?(?:减仓|止损|离场|止盈)/;
  const waitForOpportunityMethod =
    /(?:踏空|等)[^。\n；;]{0,36}(?:冰点|低位|回调|调整)[^。\n；;]{0,36}(?:大仓位|重仓|满仓)?(?:做多|杀进去|买入|建仓)/;
  const reduceFirstMethod =
    /(?:先|肯定|优先)[^。\n；;]{0,8}(?:减仓|止盈|卖出)[^。\n；;]{0,8}(?:再说|再讲|再处理)/;
  const decisionBasisMethod =
    /(?:买入|卖出|交易|操作)[^。\n；;]{0,16}(?:基于|依据|看)[^。\n；;]{0,24}(?:逻辑|模式|战法|纪律|体系|规则|感觉)/;
  const emotionalSellMethod =
    /(?:特别想买|想炫耀|冲动|兴奋|贪婪)[^。\n；;]{0,24}(?:的时候|时)[^。\n；;]{0,28}(?:就可以|应该|适合|该)[^。\n；;]{0,8}(?:卖出|卖了|减仓|止盈)/;
  const cycleTimingMethod =
    /(?:本来|通常|一般)?这种[^。\n；;]{0,20}(?:第[一二三四五六七八九十0-9]+天)[^。\n；;]{0,12}(?:低吸|买|卖|减仓)[^。\n；;]{0,12}(?:合适|比较好|适合)/;
  const technical = text.match(technicalMethod)?.[0]?.trim();
  if (technical) matched.push(technical);
  const point = text.match(methodPoint)?.[0]?.trim() ?? text.match(standalonePoint)?.[0]?.trim();
  if (point) matched.push(point);
  const conditional = text.match(conditionalMethod)?.[0]?.trim() ?? text.match(actionAsMethod)?.[0]?.trim();
  if (conditional) matched.push(conditional);
  const ruleBased = text.match(methodByRule)?.[0]?.trim();
  if (ruleBased) matched.push(ruleBased);
  const noTrade = text.match(explicitNoTradeMethod)?.[0]?.trim();
  if (noTrade) matched.push(noTrade);
  const reclaimFailure = text.match(reclaimFailureMethod)?.[0]?.trim();
  if (reclaimFailure) matched.push(reclaimFailure);
  const waitForOpportunity = text.match(waitForOpportunityMethod)?.[0]?.trim();
  if (waitForOpportunity) matched.push(waitForOpportunity);
  const reduceFirst = text.match(reduceFirstMethod)?.[0]?.trim();
  if (reduceFirst) matched.push(reduceFirst);
  const decisionBasis = text.match(decisionBasisMethod)?.[0]?.trim();
  if (decisionBasis) matched.push(decisionBasis);
  const emotionalSell = text.match(emotionalSellMethod)?.[0]?.trim();
  if (emotionalSell) matched.push(emotionalSell);
  const cycleTiming = text.match(cycleTimingMethod)?.[0]?.trim();
  if (cycleTiming) matched.push(cycleTiming);
  if (rhythmSell.test(text) && rhythmBuy.test(text)) {
    matched.push("冲高卖点/分歧低吸方法");
  }
  return matched;
}

/** 截图里出现两个以上就是行情软件界面，表头不是持仓状态。 */
const SCREENSHOT_MARKERS: string[] = [
  "自选股", "持仓股", "分时 日K", "日K 周K", "量比", "市盈TTM", "流通", "前复权", "筹码",
];

/**
 * 主语是别人时，这一段的动作不是本人的（2026-12-16）。
 *
 * KOL 自己频道里缺主语时主语就是他，所以「600519 加仓」是他本人的操作。
 * 但句子点出了别的主语，动作就属于那个主语：「对，大哥出手了」不是他卖出，
 * 「木头姐地板剁蛋英伟达」不是他卖出，「机器人开局惯性冲高之后 还是偏兑现的」
 * 说的是板块，不是人。
 *
 * 判断只看分句：主语词必须出现在动作词之前的同一分句里；
 * 带第一人称（「我买了」）或跟随词（「跟着大哥买」）时保留 —— 那说明施事是人。
 */
const GENERIC_TRADE_SUBJECTS: string[] = [
  "有人", "很多人", "大家", "散户", "投资者", "别人", "他们", "你们", "谁都", "不少人",
  "资金", "主力", "机构", "基金", "公司", "股东", "高管", "北向", "外资",
  "大哥", "大姐", "大聪明", "木头姐", "群友", "同学", "各位", "小散",
  "游资", "席位", "量化", "个股", "盘面", "板块", "题材", "指数", "大盘",
  "方向", "机器人", "各方", "各路", "同行", "圈子",
];

/**
 * 「跟着」标记 —— 跟着别人做依然是本人的操作。
 */
const FOLLOW_MARKERS = ["跟着", "跟随", "随他", "随你", "跟你"];

/**
 * 第一人称 —— 说话人自己是主语。
 */
const SPEAKER_SUBJECT_MARKERS = ["我", "俺", "咱", "本人", "自己"];

/** 祈使式关注短语 —— 有这些时，关注是结论。 */
const WATCH_IMPERATIVE_TERMS: string[] = [
  "可以关注", "值得关注", "建议关注", "重点关注", "先关注", "关注一下", "关注下", "保持关注", "加关注",
];

/** 不是持仓主语的「持仓」——「空头持仓」「机构持仓」。 */
const POSITION_NON_HOLDING_PREFIX = ["空头", "多头", "机构", "基金", "北向", "外资", "融资"];

/** 交通工具的「下车」不是卖出。 */
const NON_TRADE_VEHICLE_MARKERS = ["机器人", "汽车", "司机", "乘客", "高铁", "地铁", "列车"];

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
  // 午评 / 收评 = 对已经走完的半场做回顾，归复盘不归计划
  午评: 1,
  午评总结: 1,
  收评: 1,
};

/**
 * 盘前 / 次日计划类词。
 *
 * 「明日思路」「盘前思路」这类标题，在 A 股群里几乎都是收盘后发的
 * 次日计划 —— 和盘中「今天买入 600519」是完全不同的两类信息，
 * 混在一起高亮会让人误以为已经成交。
 */
export const PLAN_TERMS: Record<string, number> = {
  // 标题式写法（2026-11-19 审计：这些在盘前窗里大量出现但一个都没认出来）
  早盘预案: 1,
  开盘前思路: 1,
  早评: 1,
  盘前热点: 1,
  晚间思路: 1,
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
  // 盘中计划语域（2026-12-09 全量人工改判复核）：这些短语描述“准备怎么做”
  // 或“当前计划如何管理持仓”，不是本人已经成交的操作。
  今日思路: 1,
  早上思路: 1,
  短线方面: 1,
  减仓为主: 1,
  持股为主: 1,
  控仓看看: 1,
  处理手里: 1,
  低吸做T: 1,
  冲高减仓: 1,
  拉高减仓: 1,
  冲高减一点: 1,
  暂时没看到买点: 1,
  暂时没看到合适的买点: 1,
};

/**
 * 这些短语本身就是计划语域，不能只作为“计划权重”参与词频竞争。
 * 例如“中京今天减仓为主”里的“减仓”是管理计划，不是已成交卖出。
 */
const PLAN_SEMANTIC_TERMS = [
  "今日思路",
  "早上思路",
  "短线方面",
  "减仓为主",
  "持股为主",
  "控仓看看",
  "处理手里",
  "低吸做T",
  "冲高减仓",
  "拉高减仓",
  "冲高减一点",
  "暂时没看到买点",
  "暂时没看到合适的买点",
] as const;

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
    // 「【补充策略】…」只是栏目名，后面跟午评就是复盘、跟明日思路才是计划
    term: "补充策略",
    action: "plan",
    // 2026-11-25：去掉裸「标的」—— 它只是语域词，不是计划证据；
    // 带冒号的「标的：」仍由 TARGET_COLON_RE 单独处理。
    context: ["计划", "思路", "明日", "明天", "次日", "后天", "盘前", "全天", "午评", "早评", "复盘"],
    weight: 0.9,
  },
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
/**
 * 周X + 计划词 —— 中间允许夹词。
 *
 * 「周三 晚间思路」「周三早盘预案」「周三 的 复盘思路」都要认出来。
 * 之前只允许空格和「的」，夹一个词就整条丢了
 * （2026-11-19 审计：盘前计划召回只有 2%）。
 */
const WEEKDAY_PLAN_RE =
  /周[一二三四五六日天末][^\n]{0,8}?(思路|计划|打法|策略|预案|早评|午评|标的|预期)/g;
const WEEKDAY_REVIEW_RE = /周[一二三四五六日天末][^\n]{0,8}?(复盘|回顾|总结)/g;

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
  /(\d{1,2})\s*[.\-/月]\s*(\d{1,2})\s*[日号]?\s*(策略|思路|计划|标的|打法|预期)/g;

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

/**
 * 研报里的**评级短语** —— 里面的买卖词不是交易动作。
 *
 * 「维持买入评级」「给予增持评级」「首次覆盖」是券商的评级语，
 * 不是「他买了」。这些短语所占的字位要先占住，
 * 里面的「买入」「增持」就不能再当买卖信号。
 */
const RATING_PHRASES = [
  "买入评级", "卖出评级", "增持评级", "减持评级", "中性评级", "投资评级",
  "审慎增持", "推荐买入", "推荐增持", "维持买入", "维持卖出", "维持增持",
  "维持减持", "给予买入", "给予增持", "给予卖出", "首次覆盖", "首次给予",
];

/**
 * 研报栏目标题 —— 公众号/财联社的固定栏目名。
 *
 * 「星大派每日热点（1119）」「【电报解读】」「【付费微博】」这类，
 * 都是研报/资讯，不是本人交易动作。
 */
const RESEARCH_COLUMN_MARKERS = [
  "每日热点", "电报解读", "付费微博", "付费内容", "早间速览", "晚间速览",
  "早盘新闻", "早间新闻", "盘前新闻", "风险汇报", "研报解读", "每日早报", "新闻速览",
];

/**
 * 券商界面 / 行情截图里的表头和盘口 —— 出现这些就不是「成交」。
 *
 * 「买入 卖出 撤单 持仓 查询」是菜单栏，「买1 13.51」是五档盘口，
 * 都不是交易动作（2026-11-19 审计：约 23 条）。
 */
const BROKER_UI_MARKERS = [
  "委托时间", "委托数量", "委托价格", "委托金额", "成交数量", "成交均价",
  "成交时间", "成交金额", "撤销数量", "逐笔成交", "五档", "十档",
  "买1", "卖1", "买2", "卖2", "买三", "卖三", "卖四", "买四",
];

/**
 * 券商 App 的菜单栏 —— 「买入 / 卖出 / 撤单 / 持仓 / 查询」。
 *
 * 这些词要**成组**出现才算界面截图：
 * 单说「持仓」是持仓备注，单说「成交」是聊天。
 */
const BROKER_MENU_WORDS = ["买入", "卖出", "撤单", "持仓", "查询", "委托", "可撤"];

/**
 * 非 A 股的标的 —— 出现这些、又没有 A 股字样，就不是 A 股买卖。
 */
const NON_A_SHARE_MARKERS = [
  "沪金", "伦敦金", "金价", "银价", "原油", "期货", "纳指", "纳斯达克",
  "标普", "道琼斯", "道指", "美股", "港股", "恒指", "恒生", "日经",
  "比特币", "以太坊", "原油宝", "美元指数",
  // 2026-11-21：「暂停 KOSPI 程序化买入」被判成买入 —— 外盘指数同样不是 A 股操作
  "KOSPI", "韩股", "韩国交易所", "韩国股市", "日经225", "德国DAX", "富时",
];

/** 出现这些就说明说的是 A 股 —— 那就不受上一条的约束。 */
const A_SHARE_MARKERS = [
  "A股", "沪深", "创业板", "科创板", "北交所", "人民币", "两市",
  "沪指", "深成指", "上证", "自选股",
];

/**
 * 「兑现」的业绩义 —— 这些词跟着「兑现」，说的不是卖出。
 *
 * 「业绩兑现」「兑现业绩指引」「逻辑兑现」都是好消息，
 * 判成卖出是错的（2026-11-19 审计：17 条里 10 条是业绩义）。
 */
const FULFILLMENT_NON_SELL = [
  "业绩", "指引", "预期", "逻辑", "目标", "营收", "净利", "利润预期", "超预期",
];

/**
 * 互动类前缀：标签 + 昵称 + 时间。
 *
 * 「【互动】潜伏的学徒 11:36 张明敏」—— 「潜伏」是昵称，不是买卖。
 * 这段前缀不参与判定（2026-11-19 审计：约 10 条）。
 */
const INTERACTION_PREFIX_RE =
  /^\s*(?:【互动】|【群主】|【提问】|【回复】|【问答】)\s*[^\n]{0,24}?\d{1,2}:\d{2}(?::\d{2})?\s*/;

/**
 * 聊天记录型前缀：昵称 + 完整日期时间。
 *
 * 「李朋 2026-11-19 10:21:59 …」「果果要加油呀 2026-06-10 14:57:47」
 * —— 全量实测（2026-11-21，CSV 状态机解析 286,426 条有效正文）
 * 41,406 条消息带这种前缀。
 * 前缀里的昵称会被当正文：`加油` 命中「加」，`复盘哥牛肉铺` 命中「复盘」，
 * 于是纯昵称的消息被判成 plan / review / buy（2026-11-20 实测：
 * 「果果要加油呀 …」判 plan，「复盘哥牛肉铺的小迷弟 …」判 review）。
 *
 * 只剥前缀，不动正文 —— 「李朋 2026-11-02 14:44:06 明哥，加仓了没？」
 * 后面的正文才是要判的东西。
 */
const CHATLOG_PREFIX_RE =
  /^\s*[\u4e00-\u9fa5A-Za-z0-9_\-.]{1,16}\s+20\d{2}[-/]\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?\s*/;

/**
 * 回复引文：`回复@某人：…` 或 `某人：… 回复：…`。
 *
 * 全量实测 6,280 条消息带「回复@」（另 2,579 条是「回复：」写法）。被引的那段是**别人说的话**，
 * 不能当播主本人的动作：
 * 「聚焦买最：…找不到好的出手点了 回复：如果是那种情况，那就只能当成套利预期了」
 * 前半句是提问者在说「出手点」，被规则当成了卖出。
 *
 * 处理方式：把这句引文挖空（换成等长占位空格），保留偏移量不变，
 * 这样命中位置和正文对齐，高亮范围也不会错位。
 */
const QUOTE_BLOCK_BREAKS = ["\n", "\r", "。", "；", "！", "？", "?", "!"];

/** 引文块开头必须是「某人：」这种标签，且标签前只能是空白。 */
const QUOTE_LABEL_HEAD_RE = /^[\s]*[^\s：:，,。；;！!？?]{1,20}\s*[:：]/;

/** 只回复某人、正文另起一段：`回复@某某：…`。 */
const REPLY_AT_PREFIX_RE = /^\s*回复\s*[@＠][^\n：:]{1,24}\s*[:：]\s*/;

/**
 * 正文末尾的引用尾巴：`…我的看法//@某人:他说的那段`。
 *
 * 实测 513 条带 `//@`，后半段是被引的别人的话。
 * 只遮「//@」之后的部分；前面正文（以及正文里的名句）不动。
 */
const FORWARD_QUOTE_TAIL_RE = /\/\/\s*[@＠][^\n]*$/;

/** 独立成行的引用块：`引用 某人：`，引用内容不属于当前 KOL 的陈述。 */
const QUOTE_SECTION_RE = /(?:^|\n)\s*(?:引用|原文引用)\s*[^\n：:]{1,24}\s*[:：]\s*/g;

/** 聊天记录另有「时间 昵称 时间」写法（实测 174 条）。 */
const CHATLOG_PREFIX_ALT_RE =
  /^\s*20\d{2}[-/]\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?\s*[^\s]{1,16}\s+20\d{2}[-/]\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?\s*/;

/**
 * 采集消息常见的「KOL 昵称 + 月日时间」头。
 *
 * 例：`👑 全英格尔 11-25 11:06`，也有 `11-19 09:10 / 全英格尔 11-19 09:10 /`
 * 这种被采集器拼上日期前缀的写法。昵称不是正文：`全英格尔` 里的「格尔」
 * 会被股票简称扫描误认成「格尔软件」。这里只遮头部，保留后续正文的偏移。
 */
const KOL_HEADER_TIMESTAMP = String.raw`(?:(?:20\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2})|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2})\s+\d{1,2}:\d{2}(?::\d{2})?`;

/**
 * A chat log can contain several speakers in one stored message. Only an
 * explicitly configured KOL nickname enables this hard gate. The channel name
 * is a display label, not proof that the first chat-log label is the owner.
 * A bare `name:` line is treated as a speaker only when at least two such
 * labels occur, so normal prose such as `标的一：...` is not masked by itself.
 */
const SPEAKER_BLOCK_HEAD_RE = new RegExp(
  String.raw`(?:^|\n)(?:👑\s*)?([^\s/：:【】]{1,24})(?:(?:\s*[:：])|(?:\s+${KOL_HEADER_TIMESTAMP}))\s*`,
  'g',
);
const TIMESTAMP_COLON_SPEAKER_BLOCK_HEAD_RE = new RegExp(
  String.raw`(?:^|\n)\s*${KOL_HEADER_TIMESTAMP}\s*[:：]\s*(?:👑\s*)?([^\s/：:【】]{1,24})(?:\s*[:：]|\s+${KOL_HEADER_TIMESTAMP})?\s*`,
  'g',
);
const ATTRIBUTION_ONLY_HEAD_LABELS = new Set([
  '博主说', '转自', '援引', '原文', '摘录', '转发',
]);
/**
 * Column/genre headings can look like `补充策略 11-16 23:55` to the generic
 * speaker parser. They are message structure, not participant identities.
 */
const NON_SPEAKER_HEAD_LABELS = new Set([
  ...ATTRIBUTION_ONLY_HEAD_LABELS,
  '补充策略', '策略合集', '早评', '午评', '复盘', '盘前策略', '早盘策略',
  '盘前思路', '明日策略', '明日思路', '今日复盘', '今日思路', '收评',
  '核心结论', '一句话结论', '核心观点', '投资建议', '风险提示', '操作建议',
  // #157 结构标签白名单：这些行首标签是消息结构，不是人名，绝不能当成
  // 「他人」或真正的发言人。注意「互动/交流/股友互动/訂閱」故意不在里面 ——
  // 它们是成员栏目名，后面跟的是成员发言（保留为 member）。
  '观点', '补充解析', '补发', '自定义',
  '抖音群消息', '提问', '回答', '微博', '声明', '图片', '图片消息',
  '图片1', '图片2', '总资产', '资产', 'pe(ttm)', '盘面分析', '耐心一点',
  '相关标的再梳理如下', '名称代码', '阿尔茨海默病',
  '股池更新', '持仓', '买卖记录', '语音转文字', '收到一条语音消息',
  // 「群主/讲师/老师」故意不进来：它们是角色标签，由发言人提示里的
  // ROLE_SPEAKER_LABELS 单独处理（头里挂角色 = 按频道主内容看）。
]);
const KOL_HEADER_PREFIX_RE = new RegExp(
  String.raw`^\s*(?:(?:${KOL_HEADER_TIMESTAMP}\s*\/\s*)+)?(?:👑\s*)?[^\s/：:]{1,24}\s+${KOL_HEADER_TIMESTAMP}\s*(?:\/\s*)?`,
);

/** 采集器也会把签名夹在正文中间：`【星星奶爸】【2026-11-29 21:17】`. */
const BRACKETED_KOL_SIGNATURE_RE = /【[^】\n]{1,24}】【?20\d{2}[-/]\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?】?/g;

/** OCR/卡片正文常见的皇冠签名，可能紧跟在图片文字之后，而不是消息开头。 */
const CROWN_KOL_SIGNATURE_RE = new RegExp(
  String.raw`👑\s*[^\s/：:]{1,24}\s+${KOL_HEADER_TIMESTAMP}`,
  "g",
);

/** 行首的 `全英格尔 11-27 14:30` 签名。 */
const LINE_KOL_SIGNATURE_RE = new RegExp(
  String.raw`(?:^|\n)\s*[^\s/：:]{1,24}\s+${KOL_HEADER_TIMESTAMP}\s*(?:\/\s*)?`,
  "g",
);

/**
 * 放在句末、说明这是提问而不是陈述的疑问词。
 *
 * 「益通-5%有没有人抄底？」「@no0ne? 怎么止盈」「都卖了?」
 * —— 全量实测买卖命中里 331 条含问号，177 条问号 + 疑问词。
 * 问句是在问别人，不是自己的操作。
 */
const BRACKETED_SPEAKER_HEAD_RE = new RegExp(
  String.raw`^\s*(?:👑\s*)?【([^】\n]{1,24})】\s*【?${KOL_HEADER_TIMESTAMP}】?\s*(?:\/\s*)?`,
);
const TIMESTAMP_FIRST_SPEAKER_HEAD_RE = new RegExp(
  String.raw`^\s*${KOL_HEADER_TIMESTAMP}\s*(?:\/\s*)?\s+([^\s/：:]{1,24})\s+${KOL_HEADER_TIMESTAMP}\s*(?:\/\s*)?`,
);
const SPEAKER_HEAD_RE = new RegExp(
  String.raw`^\s*(?:👑\s*)?([^\s/：:【】]{1,24})\s+${KOL_HEADER_TIMESTAMP}\s*(?:\/\s*)?`,
);

function normalizeSpeakerIdentity(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[\s\u200b-\u200d\ufeff]+/g, '')
    .replace(/[【】\[\]「」]/g, '')
    .replace(/^[@*]+|[@*]+$/g, '')
    .toLocaleLowerCase('zh-CN');
}

/**
 * 当前频道里应当被当作“本人”的唯一身份。
 *
 * 异名发言人属于硬门禁，只有管理员显式配置 KOL 昵称时才成立。channelName
 * 仍会被 prepareSignalText 作为签名遮掉，但不能把同名的栏目标题或聊天记录
 * 标签推断成消息作者。
 */
export function resolveSignalSpeakerIdentity(
  channelName?: string | null,
  kolNickname?: string | null,
): string {
  void channelName;
  return normalizeSpeakerIdentity(kolNickname?.trim() || '');
}

interface SpeakerBlockHead {
  start: number;
  label: string;
  strong: boolean;
}

/**
 * A speaker label is a name, not a sentence and not a heading.
 *
 * The head patterns accept anything in front of a colon, so ordinary text
 * was read as a speaker: "围绕节点附近，题材有两样东西：" is a sentence that
 * ends with a colon, and "1、指数：" is a numbered heading. Both of them
 * were treated as another person talking, which destroyed the message: the
 * body after such a label was masked as a foreign speaker, and a message
 * with a strong head plus one of them was dropped as a chat transcript.
 *
 * A name does not contain Chinese punctuation and does not start with a
 * digit.
 */
const SPEAKER_LABEL_PUNCTUATION = /[\u3000-\u303f\uff00-\uffef,;.!?]/;

function isSpeakerLabel(label: string): boolean {
  if (!label) return false;
  if (SPEAKER_LABEL_PUNCTUATION.test(label)) return false;
  if (/^[0-9]/.test(label)) return false;
  return true;
}

function findSpeakerBlockHeads(text: string, kolNickname?: string | null): SpeakerBlockHead[] {
  const heads: SpeakerBlockHead[] = [];
  for (const [pattern, timestampFirst] of [
    [SPEAKER_BLOCK_HEAD_RE, false] as const,
    [TIMESTAMP_COLON_SPEAKER_BLOCK_HEAD_RE, true] as const,
  ]) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const markerOffset = match[0].startsWith('\n') ? 1 : 0;
      const label = match[1]?.trim();
      if (!label) continue;
      const normalizedLabel = normalizeSpeakerIdentity(label);
      if (NON_SPEAKER_HEAD_LABELS.has(normalizedLabel)) continue;
      if (!isSpeakerLabel(label)) continue;
      const strong = timestampFirst
        || new RegExp(String.raw`\s+${KOL_HEADER_TIMESTAMP}\s*$`, 'u').test(match[0].trimEnd());
      heads.push({ start: match.index + markerOffset, label, strong });
    }
  }

  // The configured nickname at the head of the message is the owner, even
  // when the timestamp is written in a form the patterns do not know
  // ("郦小七 21:49:53"). Without it the numbered headings of the message
  // ("1、指数：") look like the only speakers in the message and their
  // blocks get masked.
  const nickname = normalizeSpeakerIdentity(kolNickname?.trim() || '');
  if (nickname) {
    const head = text.slice(0, nickname.length + 2);
    if (normalizeSpeakerIdentity(head.slice(0, nickname.length)) === nickname) {
      const duplicate = heads.some(
        (entry) => entry.start === 0 && normalizeSpeakerIdentity(entry.label) === nickname,
      );
      if (!duplicate) {
        heads.unshift({ start: 0, label: nickname, strong: true });
      }
    }
  }
  return heads;
}

/**
 * A chat transcript with multiple named speakers is not attributable to the
 * channel owner unless an explicit KOL nickname proves which block is theirs.
 * A timestamped structure is required, so ordinary prose with several
 * `label:` lines is not discarded.
 */
function hasUnverifiedMultiSpeakerLog(
  text: string,
  channelName?: string | null,
  kolNickname?: string | null,
): boolean {
  if (resolveSignalSpeakerIdentity(channelName, kolNickname)) return false;
  const heads = findSpeakerBlockHeads(text, kolNickname);
  const labels = new Set(heads.map((head) => normalizeSpeakerIdentity(head.label)));
  return labels.size >= 2 && heads.some((head) => head.strong);
}

function maskForeignSpeakerBlocks(
  text: string,
  channelName?: string | null,
  kolNickname?: string | null,
): string {
  const expected = resolveSignalSpeakerIdentity(channelName, kolNickname);
  if (!expected) return text;

  const heads = findSpeakerBlockHeads(text, kolNickname);

  const distinctLabels = new Set(heads.map((head) => normalizeSpeakerIdentity(head.label)));
  // A strong head is the owner of the message. When the owner is known, the
  // labels without a timestamp inside the message are the owner's own
  // headings, not other people talking.
  const ownerKnown = heads.some((head) => head.strong);
  const allowBareLabels = distinctLabels.size >= 2 && !ownerKnown;
  const effectiveHeads = heads.filter((head) => head.strong || allowBareLabels);
  if (effectiveHeads.length === 0) return text;

  let out = text;
  for (let i = 0; i < effectiveHeads.length; i += 1) {
    const head = effectiveHeads[i];
    const normalizedLabel = normalizeSpeakerIdentity(head.label);
    // A normalized nickname can be glued to a timestamp (`name2026-...`).
    // The first head is the stored message owner when it starts with the
    // configured nickname; never mask that block or its following body.
    if (normalizedLabel === expected || (head.start === 0 && normalizedLabel.startsWith(expected))) {
      continue;
    }
    const end = effectiveHeads[i + 1]?.start ?? text.length;
    out = maskRange(out, head.start, end);
  }
  return out;
}

/**
 * Extract only an explicit speaker header at the start of a message. A broker
 * title such as 【华西电子卜灿华团队】 has no timestamp and is intentionally
 * not treated as a speaker.
 */
export function extractSignalSpeaker(rawText: string): string | null {
  const raw = normalizeHtmlWhitespace(rawText ?? '');
  if (!raw.trim()) return null;
  for (const pattern of [
    BRACKETED_SPEAKER_HEAD_RE,
    TIMESTAMP_FIRST_SPEAKER_HEAD_RE,
    SPEAKER_HEAD_RE,
  ]) {
    const candidate = pattern.exec(raw)?.[1]?.trim();
    if (!candidate) continue;
    if (/^20\d{2}[-/]\d{1,2}[-/]\d{1,2}$/.test(candidate)) continue;
    if (NON_SPEAKER_HEAD_LABELS.has(normalizeSpeakerIdentity(candidate))) continue;
    return candidate;
  }
  return null;
}

/**
 * Foreign speakers are ignored only when the channel has an explicit KOL
 * nickname. Messages without such configuration, or without a speaker header,
 * still flow through the normal classifier; body text must never be used to
 * infer the speaker.
 */
export function isForeignSignalSpeaker(
  rawText: string,
  channelName?: string | null,
  kolNickname?: string | null,
): boolean {
  const expected = resolveSignalSpeakerIdentity(channelName, kolNickname);
  if (!expected) return false;
  const detected = extractSignalSpeaker(rawText);
  if (!detected) return false;
  return normalizeSpeakerIdentity(detected) !== expected;
}

const QUESTION_TAIL_RE =
  /(?:有没有|要不要|能不能|该不该|是不是|会不会|怎么|如何|什么|哪[个只些]|吗|呢|嘛)\s*[？?][ \tA-Za-z]{0,4}$|[？?][ \tA-Za-z]{0,4}$|(?:哪些|什么|多少|几个|哪只|哪位)[\s ]*$|(?:能|可以|行|好|该|要|会|买|加|减|上|下|看|做|关注)[^，,。；;！!\n\r]{0,24}(?<!得)不\s*$/;

/**
 * An interrogative word without a question mark.
 *
 * "好当家虽然小亏，旋极总是加仓加对了吧" and "从东方海洋卖出的中银烟台会不会都买德龙"
 * are questions, but the question tail needs a question mark and these have
 * none - so the action inside them was read as the person's own trade.
 */
const INTERROGATIVE_WITHOUT_MARK_RE =
  /(?:会不会|是不是|能不能|要不要|该不该|有没有|行不行|好不好|对不对|可不可以|能否|对吧|是吧|行吧|好吧|好吗|行吗|是吗|了吧)[^，,。；;！!\n\r]{0,12}$/;

/** 没有问号的反问句也能表达「这也能叫有把握？」。 */
const RHETORICAL_QUESTION_RE =
  /(?:能有多大|哪来的|凭什么|难道|怎么会|有什么(?:信心|理由|逻辑|底气)?|谁给(?:你)?[^，,。；;！!\n\r]{0,8}(?:信心|勇气|理由))[^，,。；;！!\n\r]{0,48}(?:买|卖|加仓|减仓|低吸|追涨|上车|下车|做多|做空|持有)/;

/**
 * 只由栏目名构成的标题消息。
 *
 * 「【补充策略】」单独一条（严格全条匹配：实测仅 1 条；另有 205 条消息里
 * 夹着一行纯栏目标题、共 212 行，属可选收紧项）会被 PLAN_TERMS 判成盘前计划，
 * 但它没有任何内容 —— 既没有标的，也没有方向，进计划页就是噪音。
 *
 * 注意不能按长度一刀切：「【宏柏新材重点更新】」「#液冷」虽然也短，
 * 但它们带标的/题材信息，是有用的标题。
 */
const BARE_COLUMN_TITLE_RE =
  /^[\s　]*(?:[【\[#]\s*(?:补充策略|策略合集|早评|午评|复盘|盘前策略|早盘策略|收评|今日复盘|明日策略)\s*[】\]#]?[\s　]*)+$/;

/**
 * 标题行里的体裁。
 *
 * 专栏类频道每天发同名的几栏，栏目标题就是体裁：
 *
 *   「【V专栏】《V专栏》--- 12-16早点 ---」      → 盘前计划
 *   「【V专栏】《V专栏》--- 12-15 上午盘中---」  → 盘中播报
 *   「《模拟教学》12-15收盘几句话」               → 收盘复盘
 *   「《模拟实战教学》--- 模拟盘教学逻辑 ---」     → 模拟盘的计划
 *
 * 这些标题里带着日期和栏目名，正文里出现的「低吸」「止盈」说的是这一栏
 * 里的内容，不是本人的新成交。标题的体裁压过正文的动作词。
 *
 * 只在第一行确实是标题时生效：第一行带书名号或方括号，或者以 --- 结尾。
 * 「早盘低吸了600519」这种一整行的成交播报没有标题，不受影响。
 */
const TITLE_LINE_GENRE: Array<{ pattern: RegExp; action: TradingAction }> = [
  { pattern: /早点|盘前几句话|早盘计划|开盘前|盘前/, action: "plan" },
  { pattern: /模拟盘教学逻辑|教学逻辑/, action: "plan" },
  { pattern: /上午盘中|下午盘中|盘中|中午几句话/, action: "experience" },
  { pattern: /收盘几句话|收盘|复盘总结|复盘汇总|复盘/, action: "review" },
  { pattern: /问题解答|会议纪要|纪要/, action: "research" },
];

function looksLikeTitleLine(line: string): boolean {
  if (!line.trim()) return false;
  if (line.includes("《") || line.includes("【")) return true;
  return /-{3,}\s*$/.test(line.trim());
}

function detectTitleLineGenre(text: string): { action: TradingAction; term: string } | null {
  const line = text.split("\n", 1)[0] ?? "";
  if (!looksLikeTitleLine(line)) return null;
  for (const { pattern, action } of TITLE_LINE_GENRE) {
    const match = line.match(pattern);
    if (match) return { action, term: match[0] };
  }
  return null;
}

/**
 * 体裁闸门 —— 这条消息整体是什么文体。
 *
 * 买卖信号要求「施事（本人）对具体标的做了买卖」。
 * 一句话里出现「买入」「减仓」不构成这个断言，前提还得是**本人的话**：
 * 转述别人的观点、券商研报的段落标题、早间/午间评论，说的都不是本人的成交。
 *
 * 2026-11-25 复核：14 条「研报/评论被当成盘前计划」全是语域问题 ——
 * 「标的」「早评」「盘前思路」在研报和评论里是标题，不是在讲自己的操作。
 * 这类线索只能按位置判，不能按词判：同一个「午评」，
 * 在「【补充策略】…，午评：注意节奏」里是正文小节，在消息开头才是体裁。
 */
const REPOST_GENRE_LABELS = ["博主说", "转自", "援引", "原文", "摘录", "转发"];
const DOC_GENRE_LABELS = [
  "核心结论", "一句话结论", "核心观点", "投资建议", "风险提示", "操作建议",
];
const COMMENTARY_GENRE_LABELS = ["早评", "午评", "盘前思路"];

const GENRE_HEAD_RE = new RegExp(
  `^[\\s　]*(?:([【\\[#])\\s*)?(${[...REPOST_GENRE_LABELS, ...DOC_GENRE_LABELS, ...COMMENTARY_GENRE_LABELS].join("|")})`,
);

/**
 * 消息开头是不是「转述 / 文档小节 / 早午评论」体裁。
 *
 * 只认消息开头（允许前面有【】/# 包裹），不看正文中间 ——
 * 「【补充策略】指数冲高回落，午评：注意节奏」里的「午评」是正文，不能整条改成研报。
 * 转述标签本身就是动词（「博主说…」），后面接什么都是别人的话，所以不要求分隔符；
 * 文档小节标签和评论标题必须带冒号或用【】包起来，否则可能只是正文里提到这个词。
 */
function detectDocumentGenre(text: string): string | null {
  const head = text.replace(/^[\s　]+/, "");
  const match = GENRE_HEAD_RE.exec(head);
  if (!match) return null;
  const bracketed = Boolean(match[1]);
  const label = match[2];
  if (REPOST_GENRE_LABELS.includes(label)) return label;
  const after = head
    .slice(match[0].length)
    .replace(/^\s*[】\]]\s*/, "");
  if (bracketed || /^[:：]/.test(after)) return label;
  return null;
}

/** 签名/广告 —— 里面的话不是交易信号。 */
const SIGNATURE_MARKERS = [
  "加好友", "微信号", "交流号", "免费领", "扫码", "广告", "推广",
];

/** 退群类 —— 「我准备退群了，选择离场」不是卖出。 */
const QUIT_GROUP_MARKERS = ["退群", "退圈", "不玩了", "不做了", "被踢"];

/**
 * 过去时 —— 说的是已经发生完的事，属于复盘，不是当日的买卖。
 *
 * 「买了新易盛，第二天跑了」—— 那是昨天的交易。
 */
const PAST_DAY_MARKERS = ["昨天", "昨日", "前天", "昨晚", "前晚", "第二天", "上周"];

/** 第三人称的买卖 —— 「他不买，他买了就能拉红」说的不是他自己。 */
const THIRD_PERSON_MARKERS = ["他", "她", "它", "人家", "别人", "他们"];

/**
 * 「盘前」的前一个字不能是「收」——
 * 「收盘前就已经积极入场」说的是今天，不是明天（2026-11-19 审计）。
 */
const FUTURE_MARKER_BLOCKED_PREFIX: Record<string, string> = {
  盘前: "收",
};

/** 未来指向词与动作词之间允许隔多少个字符。 */
const FUTURE_WINDOW = 14;

/** 面向未来时会被改判成「计划」的强度动作（板级词、仓位状态不算）。 */
const FUTURE_SCOPED_ACTIONS: TradingAction[] = ["buy", "sell"];

const NEGATIONS = [
  "不再买入", "不再卖出", "不再加仓", "不再减仓", "不再买", "不再卖", "不再加", "不再减",
  "没有买入", "没有卖出", "没有加仓", "没有减仓", "没有买", "没有卖", "没有加", "没有减",
  "并未买入", "并未卖出", "未买入", "未卖出", "未加仓", "未减仓",
  "不要买", "不要卖", "不要加", "不要减", "不能买", "不能卖",
  "没买", "没卖", "没加", "没减", "没进", "没上",
  "没出手", "不出手", "没减仓", "不出货",
  // 「今天不要着急抄底」—— 劝阻也是一种否定，垫词在中间。
  "不要",
  "不加", "不减", "不追", "别追", "别买", "别卖", "勿追", "勿买", "勿加", "勿减",
  "不是买", "不是卖", "没必要买", "没必要卖",
  "不建议", "不推荐", "不宜", "不用", "无需", "没必要", "不能追",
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

/**
 * 计划词是不是这条消息的**标题**。
 *
 * 「全天思路：低吸 600519」—— 标题后面带冒号，整条按计划算。
 * 「【补充策略】今天减仓了华胜」—— 标签后面直接跟动作，按动作算。
 */
function isPlanHeading(text: string, at: number, term: string): boolean {
  const after = text.slice(at + term.length, at + term.length + 4).trimStart();
  return after.startsWith("：") || after.startsWith(":");
}

/**
 * 计划标题能有多长（字）。
 *
 * 「11月19日（周四）开盘前思路」这种标题有 14 个字，
 * 再长就分不清是标题还是正文了。
 */
const PLAN_TITLE_MAX_CHARS = 16;

/**
 * 意图词 —— 后面接买卖动作，是「打算做」，不是「已经做了」。
 *
 * 「起码要减仓的思路」「如果站不稳就要减仓」这类，
 * 判成卖出会让人以为已经成交了（它们其实是盘前/盘中思路）。
 */
const INTENT_MARKERS = [
  "打算", "准备", "考虑", "想", "计划", "预计", "要",
  "看情况", "看盘", "再说", "视情况",
];

/**
 * 「要」当动词用还是当词的一部分（「需要」「必须」「只要」）——
 * 后者不算意图。
 */
const INTENT_MARKER_WORD_PREFIXES = ["需", "必", "只", "很", "太", "真", "好", "哪"];

/**
 * 假设/泛指的说法 —— 里面的买卖动作不是本人的操作。
 *
 * 「只要买入就赚钱」「如果站不稳就减仓」这类，
 * 判成买卖会把「市场怎么想」当成「我要做」。
 */
const CONDITIONAL_MARKERS = [
  "只要", "如果", "假如", "要是", "除非", "万一", "倘若",
  "等跌到", "等到", "回踩", "站稳", "突破",
  "若是", "若回踩", "若跌破", "若突破", "若站上", "若不能",
  "的话",
];

/**
 * 出现在动作词之前的条件、纪律和假设（2026-12-16）。
 *
 * 「27.88不破，趋势就没问题，反弹减」把条件放在第一个分句、动作放在第二个，
 * 只看分句永远看不到条件，所以这里读整条消息：这类动作说的是一条规则
 * （不破就…、按纪律…）、一种方法（战法…）、一个猜测（估计要买到一个亿了）
 * 或者一堂课（9991的单子就买了好几笔），不是本人已经成交。
 */
const HYPOTHESIS_CONTEXT_MARKERS = [
  "创新高", "不创新高", "炸板", "不炸板", "不炸就", "封板就",
  "不破", "才会", "就会", "按纪律", "纪律", "战法", "估计", "假设", "模拟盘",
  "跌破", "回踩", "等修复", "的单子", "如果", "假如", "要是", "万一",
];

/**
 * 第一人称的实盘措辞 —— 出现这些就是本人在这段话里讲自己的操作。
 *
 * 「我的操作：早上低吸了北方华创」—— 长文、有股票名、还有动作词，
 * 但它不是研报，是实盘记录。
 */
const FIRST_PERSON_TRADE_MARKERS = [
  "我的操作", "我的仓位", "我买了", "我卖了", "我这次", "我的账户",
];

/**
 * 某处附近有没有股票指代。
 *
 * 认得出的写法：6 位代码、股票全称、唯一的简称、
 * 「中文前缀 + 拼音首字母」（新华cm）。
 */
function hasStockNear(text: string, index: number, radius = 16): boolean {
  const from = Math.max(0, index - radius);
  const to = Math.min(text.length, index + radius);
  return findStockInText(text.slice(from, to)) !== null;
}

/** 中文语境里的句子/分句边界（换行也算）。 */
const CLAUSE_BREAKS = [
  "\n", "\r", "\u3002", "\uFF1B", "\uFF01", "\uFF1F", "\uFF0C", ",", "?", "!",
] as const;

/**
 * A new stock after one of these connectors starts a fresh intent clause:
 * "德马科技...五个点我就卖了 然后鸣志电器三个多点我就卖 汇顶科技我开盘就卖了"
 * is three independent orders, not one clause that shares the "五个点" limit.
 * Without this boundary the trailing stocks inherit the first stock's limit.
 */
const CLAUSE_CONNECTOR_BREAKS = ["然后", "接着", "随后", "同时", "另外", "还有", "再就是"] as const;

function clauseStartWithConnectors(text: string, index: number): number {
  let start = 0;
  for (const ch of CLAUSE_BREAKS) {
    const at = text.lastIndexOf(ch, index - 1);
    if (at + 1 > start) start = at + 1;
  }
  for (const word of CLAUSE_CONNECTOR_BREAKS) {
    const at = text.lastIndexOf(word, index - 1);
    if (at >= 0 && at + word.length > start) start = at + word.length;
  }
  return start;
}

/**
 * The clause for a stock mention, with the prior order cut off at its verb.
 *
 * "鸣志电器三个多点我就卖 汇顶科技我开盘就卖了" is two orders: the second
 * stock starts at 汇顶科技, not at the connector, because 鸣志电器's order
 * already closed at 我就卖. Without this the second stock inherits the first
 * stock's limit/at-open parsing.
 */
export function stockClauseRangeAt(text: string, index: number): [number, number] {
  const [start0, end] = tradeClauseRangeAt(text, index);
  let start = start0;
  // Cut at the closest preceding order-closing verb that owns an earlier stock.
  const before = text.slice(start, index);
  const verbMatch = [...before.matchAll(/我就?卖[了了]?|我就?买[了了]?/g)].pop();
  if (verbMatch && verbMatch.index !== undefined) {
    const verbEnd = start + verbMatch.index + verbMatch[0].length;
    if (verbEnd > start) start = verbEnd;
  }
  return [start, end];
}

/** 取出某个位置所在的「句」。边界是换行和句末标点。 */
/**
 * A conditional limit order parsed from a clause.
 *
 * "德马科技开盘五个点我就卖了" is a limit sell at prevClose * 1.05, placed
 * before the open: it fills only if the day high reaches the limit price,
 * otherwise the order lapses. The percent is read as the offset above the
 * previous close, not an absolute price, because KOLs quote "N 个点" as the
 * move from yesterday, not a level.
 */
export interface ConditionalLimitOrder {
  /** Percent above the previous close (e.g. 5 for "+5%"). */
  percentAbovePrevClose: number;
}

/** "五个点" reads the same as "5个点"; support both numeral forms. */
const CHINESE_DIGITS: Record<string, number> = {
  零: 0, 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

function chineseNumeralToNumber(word: string): number | null {
  if (!word) return null;
  if (word === "十") return 10;
  const parts = word.split("点");
  const whole = parts[0] ?? "";
  const frac = parts[1];
  const wholeNum = CHINESE_DIGITS[whole];
  if (wholeNum === undefined) return null;
  if (frac === undefined || frac === "") return wholeNum;
  const fracNum = CHINESE_DIGITS[frac];
  if (fracNum === undefined) return null;
  return wholeNum + fracNum / 10;
}

const LIMIT_SELL_PERCENT = new RegExp(
  "(?:\u5f00\u76d8|\u6302(?:\u597d|\u4e86)?|\u6302\u5355\u4ef7|\u6302\u5355)?" +
  "[^\u3002\uff1b\uff0c]{0,12}?" +
  "(\\d+(?:\\.\\d+)?|[\u96f6\u4e00\u4e24\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341]+(?:\u70b9[\u96f6\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d])?)" +
  "\\s*(?:%|\uff05|\u4e2a\u591a?\u70b9)\\s*(?:\u6211\u5c31)?\u5356",
);;

/**
 * Parse the limit-sell condition of a clause, when the clause states one.
 * Returns null when the clause is an unconditional market sell.
 */
export function parseConditionalSellLimit(clause: string): ConditionalLimitOrder | null {
  const match = clause.match(LIMIT_SELL_PERCENT);
  if (!match) return null;
  const raw = match[1];
  const percent = /^\d/.test(raw) ? Number(raw) : chineseNumeralToNumber(raw);
  if (percent == null || !Number.isFinite(percent) || percent <= 0 || percent > 30) return null;
  return { percentAbovePrevClose: percent };
}

/**
 * A sell that executes at the open ("汇顶科技我开盘就卖了").
 *
 * Distinct from the conditional limit sell: this clause carries no percent,
 * so it fills at the open price (the call-auction result), not at a limit.
 * Returns true when the clause is an open-market sell.
 */
const AT_OPEN_SELL = /开盘[^。；，]{0,8}?(?:我就|我也|准备)?卖/;

export function isAtOpenSell(clause: string): boolean {
  // A percent-qualified "开盘五个点我就卖了" is a limit order, not an open fill.
  if (parseConditionalSellLimit(clause)) return false;
  return AT_OPEN_SELL.test(clause);
}

/**
 * The at-open test local to one stock: the 开盘 must come after the stock
 * mention, so "鸣志电器三个多点我就卖 汇顶科技我开盘就卖了" marks only 汇顶科技
 * as at-open, never 鸣志电器.
 */
export function isAtOpenSellAfter(clause: string, mentionStartInClause: number): boolean {
  if (parseConditionalSellLimit(clause)) return false;
  const local = clause.slice(mentionStartInClause);
  return AT_OPEN_SELL.test(local);
}

export function tradeClauseRangeAt(text: string, index: number): [number, number] {
  const start = clauseStartWithConnectors(text, index);
  let end = text.length;
  for (const ch of CLAUSE_BREAKS) {
    const at = text.indexOf(ch, index);
    if (at < 0 || at >= end) continue;
    // "电科网安，我减半了" is one action sentence: a comma that introduces the
    // speaker's own action (我/俺/咱 + verb) does NOT cut the stock from its
    // action. Skip the comma as a boundary in that case.
    const rest = text.slice(at + 1).replace(/^\s+/, "");
    if (/^[我俺咱]/.test(rest)) continue;
    end = at;
  }
  // A connector that follows this mention also ends the clause, so the next
  // stock's order does not bleed into this one ("...我就卖了 然后下一只是...").
  for (const word of CLAUSE_CONNECTOR_BREAKS) {
    const at = text.indexOf(word, index);
    if (at >= 0 && at < end) end = at;
  }
  return [start, end];
}

/**
 * Is the speaker the subject of the action in front of it?
 *
 * 「我减的只剩0.5了」—— the speaker acts. 「早上加的那些」—— the speaker
 * does not, the phrase names things.
 */
export function hasFirstPersonSubjectBefore(text: string, index: number): boolean {
  const [start] = tradeClauseRangeAt(text, index);
  const head = text.slice(start, index);
  return /[我俺咱]/.test(head);
}

/**
 * The clause says the speaker was only thinking about it.
 *
 * 「原本是想着等尾盘减点慧博」—— the intent word is not next to the action
 * (there is 「等尾盘」 in between), so the window around the action never
 * sees it and the message became a sell. The intent is a property of the
 * clause, not of the word right before the action.
 */
const PLAN_INTENT_CLAUSE_MARKERS = [
  "原本是想着", "本来想", "原本想", "原本打算", "本来打算", "原计划",
  "想着", "打算", "计划着",
];

export function hasPlanIntentBefore(text: string, index: number): boolean {
  const [start] = tradeClauseRangeAt(text, index);
  const head = text.slice(start, index);
  return PLAN_INTENT_CLAUSE_MARKERS.some((marker) => head.includes(marker));
}

/**
 * A clause is conditional only when a condition marker appears before its
 * trade actions. Examples such as "宁德时代等跌到10元再买入" must not become
 * an immediate buy even though findTermHits intentionally filters that action.
 */
export function isConditionalTradeClause(
  text: string,
  start: number,
  end: number,
): boolean {
  const clause = text.slice(Math.max(0, start), Math.min(text.length, end));
  return CONDITIONAL_MARKERS.some((marker) => clause.includes(marker));
}

/**
 * 弱信号用：同一句里有没有股票指代。
 *
 * 2026-11-20 实测：强动作（买入/卖出）的标的全句覆盖只有 68.6%，
 * 把强动作也收紧到句级会砍掉一半真信号（半径16 时才 30.2%）。
 * 所以句级只用在单字「加 / 减」这类弱词上：
 * 「谐波减速器」这种跨句误配就是靠这一条挡掉的。
 */
function hasStockInClause(text: string, index: number): boolean {
  const [start, end] = tradeClauseRangeAt(text, index);
  if (end <= start) return hasStockNear(text, index);
  return findStockInText(text.slice(start, end)) !== null;
}

/**
 * 这个位置所在的那句话是不是在提问。
 *
 * 「益通-5%有没有人抄底？」问别人抄不抄，不是自己抄了。
 * 「都卖了?」是在确认，不是动作。
 */
/**
 * 「这个位置是抄底还是割肉」—— a choice between two actions is a question,
 * not an instruction, even without a question mark.
 */
const ALTERNATIVE_QUESTION_RE = /是[^，,。；;！!\n\r]{1,10}还是/;

export function isQuestionClauseAt(text: string, index: number): boolean {
  const [start, end] = tradeClauseRangeAt(text, index);
  if (end <= start) return false;
  // tradeClauseRangeAt 的 end 指向句末标点本身，不含标点 —— 这里要把它补回来，
  // 否则「这是满仓了又？」这种整句问句的 ? 被切掉，永远判不出问句。
  const tail = text[end] === "？" || text[end] === "?" ? text[end] : "";
  const clause = (text.slice(start, end) + tail).trim();
  if (!clause) return false;
  return QUESTION_TAIL_RE.test(clause)
    || RHETORICAL_QUESTION_RE.test(clause)
    || INTERROGATIVE_WITHOUT_MARK_RE.test(clause)
    || ALTERNATIVE_QUESTION_RE.test(clause);
}

/** 把 [start, end) 换成等长空格（保留换行），偏移不变。 */
function maskRange(text: string, start: number, end: number): string {
  const chars = text.split("");
  for (let i = start; i < end; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 10 || code === 13) continue;
    chars[i] = " ";
  }
  return chars.join("");
}

/** 把所有匹配片段换成等长空格（保留换行）。 */
function maskAllMatches(text: string, re: RegExp): string {
  const global = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  let out = text;
  let match: RegExpExecArray | null;
  while ((match = global.exec(text)) !== null) {
    if (match[0].length === 0) {
      global.lastIndex += 1;
      continue;
    }
    out = maskRange(out, match.index, match.index + match[0].length);
  }
  return out;
}

/** 句读 —— 用来判断「这里是不是一个新句子的开头」。 */
const SENTENCE_BREAKS = ["。", "；", "！", "？", "?", "!", "…", "\n", "\r"];

/** 引文标签不能是人称代词 —— 那多半是本人正文，不是被引的话。 */
const QUOTE_LABEL_BLOCKLIST = ["我", "本人", "回复"];

/**
 * 找一段引文的起点。
 *
 * 先试最近的句读边界（大多数引文是「某人：… 回复：…」一句话）。
 * 不够时再在同一行里往回跨句找「句首的人名标签」：实测有一批引文
 * 中间夹着句号，比如
 *   `阿布不要怕卖飞：是不是9月28日抄底右脚的策略。反复绝望只有…才行？回复：…`
 * 只按最近句读切，块首就成了空的，引文整段漏判（2026-11-21 实测 5 条）。
 */
function findQuoteHeadStart(text: string, replyIndex: number, floor: number): number {
  let segStart = floor;
  for (let i = replyIndex - 1; i >= floor; i -= 1) {
    if (QUOTE_BLOCK_BREAKS.includes(text[i])) { segStart = i + 1; break; }
  }
  const nearBlock = text.slice(segStart, replyIndex);
  if (QUOTE_LABEL_HEAD_RE.test(nearBlock) && nearBlock.trim().length > 1) {
    return segStart;
  }

  let lineStart = floor;
  for (let i = replyIndex - 1; i >= floor; i -= 1) {
    if (text[i] === "\n" || text[i] === "\r") { lineStart = i + 1; break; }
  }

  let best = -1;
  for (let i = lineStart; i < replyIndex; i += 1) {
    const leading = text.slice(lineStart, i);
    const atSentenceStart = leading.trim().length === 0 || SENTENCE_BREAKS.includes(text[i - 1]);
    if (!atSentenceStart) continue;
    const rest = text.slice(i, replyIndex);
    if (rest.trim().length < 2) continue;
    if (!QUOTE_LABEL_HEAD_RE.test(rest)) continue;
    const label = rest.replace(/^[\s]+/, "").split(/[:：]/)[0];
    if (QUOTE_LABEL_BLOCKLIST.some((word) => label.startsWith(word))) continue;
    if (replyIndex - i > 400) continue;
    best = i;
  }
  return best;
}

function maskQuotedHeads(text: string): string {
  const spans: Array<[number, number]> = [];
  const finder = /回复\s*[:：]/g;
  let match: RegExpExecArray | null;
  while ((match = finder.exec(text)) !== null) {
    const end = match.index + match[0].length;
    // 最多回看 600 字（实测引文头部最长 574 字）
    const floor = Math.max(0, match.index - 600);
    const start = findQuoteHeadStart(text, match.index, floor);
    if (start < 0) continue;
    spans.push([start, end]);
  }
  if (spans.length === 0) return text;
  let out = text;
  for (const [s, e] of spans) out = maskRange(out, s, e);
  return out;
}

/**
 * 问答块不是播主本人的实盘陈述。
 *
 * 入群消息里常见“问：明天要减仓吗？答：明天减仓”，如果只遮住问句，
 * 回答里的动作仍会被当成播主操作。这里把标签和整段内容一起换成空格，
 * 保留字符长度和高亮偏移。
 */
function maskQaBlocks(text: string): string {
  const spans: Array<[number, number]> = [];
  const labelRe = /(?:提问|问|问题|答|回答)\s*[:：]?/g;
  let match: RegExpExecArray | null;
  while ((match = labelRe.exec(text)) !== null) {
    const start = match.index;
    const contentStart = match.index + match[0].length;
    let end = text.length;
    if (match[0].startsWith("答") || match[0].startsWith("回答")) {
      for (const boundary of ["\n", "\r", "。", "；", ";"]) {
        const at = text.indexOf(boundary, contentStart);
        if (at >= 0 && at < end) end = at;
      }
    } else {
      // 问句结束于下一个答标签；没有回答时只遮到问号，避免吞掉后文正文。
      const answerAt = text.slice(contentStart).search(/(?:答|回答)\s*[:：]/);
      const questionEnd = text.slice(contentStart).search(/[？?]/);
      if (answerAt >= 0) end = contentStart + answerAt;
      else if (questionEnd >= 0) end = contentStart + questionEnd + 1;
    }
    spans.push([start, end]);
  }
  if (spans.length === 0) return text;
  let out = text;
  for (const [start, end] of spans) out = maskRange(out, start, end);
  return out;
}

function maskQuoteSections(text: string): string {
  const spans: Array<[number, number]> = [];
  QUOTE_SECTION_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = QUOTE_SECTION_RE.exec(text)) !== null) {
    const start = match.index;
    const contentStart = match.index + match[0].length;
    // 引用通常是消息尾部；若后面还有空行分隔的本人正文，只遮引用块。
    const blankLine = text.slice(contentStart).search(/\n\s*\n/);
    const end = blankLine >= 0 ? contentStart + blankLine : text.length;
    spans.push([start, end]);
  }
  let out = text;
  for (const [start, end] of spans) out = maskRange(out, start, end);
  return out;
}

/**
 * 判定与高亮共用的预处理：把「不是正文」的片段换成等长空格。
 *
 * 只换空格、不删字符 —— 命中位置直接拿去算高亮的 start/end，
 * 一旦删字符，偏移就和原文对不上了。
 */
export function prepareSignalText(
  raw: string,
  channelName?: string | null,
  kolNickname?: string | null,
): string {
  let text = maskForeignSpeakerBlocks(raw, channelName, kolNickname);
  text = maskAllMatches(text, INTERACTION_PREFIX_RE);
  text = maskAllMatches(text, CHATLOG_PREFIX_RE);
  text = maskAllMatches(text, CHATLOG_PREFIX_ALT_RE);
  text = maskAllMatches(text, KOL_HEADER_PREFIX_RE);
  text = maskAllMatches(text, BRACKETED_KOL_SIGNATURE_RE);
  text = maskAllMatches(text, CROWN_KOL_SIGNATURE_RE);
  text = maskAllMatches(text, LINE_KOL_SIGNATURE_RE);
  // 频道名与 KOL 昵称不一定相同。两个都要遮掉：使用自定义昵称时，
  // 频道名仍可能出现在签名里，不能留给股票简称匹配。
  const aliases = [...new Set(
    [kolNickname?.trim(), channelName?.trim()].filter(
      (value): value is string => Boolean(value),
    ),
  )].sort((a, b) => b.length - a.length);
  for (const alias of aliases) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = maskAllMatches(text, new RegExp(escaped, "g"));
  }
  text = maskAllMatches(text, REPLY_AT_PREFIX_RE);
  text = maskQaBlocks(text);
  text = maskQuotedHeads(text);
  text = maskQuoteSections(text);
  text = maskAllMatches(text, FORWARD_QUOTE_TAIL_RE);
  // A stock alias followed by a sector qualifier names a theme, not that listed
  // company. Mask only the alias, preserving offsets and action words.
  for (const mention of findStockMentionsInText(text)) {
    if (/^[\s　]*(?:板块|行业|概念|赛道|产业链|题材|方向)/.test(text.slice(mention.end))) {
      text = maskRange(text, mention.start, mention.end);
    }
  }
  return text;
}

/** 这个位置前面有没有否定词。 */
/**
 * 否定词与动作词之间允许夹的「垫词」。
 *
 * 「不建议**去**抄底」—— 不和建议是修饰「抄底」的，
 * 中间隔了一个「去」。这些垫词要跳过再判断否定。
 */
const NEGATION_FILLERS = [
  "考虑", "轻易", "盲目", "随意", "随便",
  "去", "要", "会", "能", "可以", "再", "先", "急着", "着急", "打算",
  // 「不建议追涨打板」「不是买点」—— 中间夹的动词/判断词要先剥掉
  "追涨", "追高", "追", "是",
];

/**
 * 这个动作词前面有没有意图词（要/打算/如果…）。
 */
function hasIntentMarkerBefore(text: string, index: number, termEnd: number): boolean {
  const from = Math.max(0, index - 8);
  const window = text.slice(from, index);
  // 「减仓了」「今天买入了」—— 后面带「了」是已经做了，不是打算做
  if (text[termEnd] === "了") return false;
  return INTENT_MARKERS.some((marker) => {
    if (!window.endsWith(marker)) return false;
    // 「要」在「需要」「必须」「只要」里是词的一部分，不算意图
    if (marker === "要") {
      const before = window[window.length - marker.length - 1];
      if (before && INTENT_MARKER_WORD_PREFIXES.includes(before)) return false;
    }
    return true;
  });
}

/**
 * 这段话是不是在讲假设/泛指（「只要…就…」「如果…就…」）。
 */
function hasConditionalMarkerBefore(text: string, index: number): boolean {
  const [start] = tradeClauseRangeAt(text, index);
  const window = text.slice(start, index);
  return CONDITIONAL_MARKERS.some((marker) => window.includes(marker));
}

/**
 * 本人实盘的措辞（第一称 + 操作）。
 */
function hasFirstPersonTrade(text: string): boolean {
  return FIRST_PERSON_TRADE_MARKERS.some((marker) => text.includes(marker));
}

/**
 * 明确的第一人称已执行动作，比「我的操作」这类泛称更强。
 *
 * 转述前缀通常让整条内容归 research；但「博主说：我买了…」这种带直接
 * 完成体动作的记录，仍然描述了 KOL 本人已经发生的成交，不能被前缀吞掉。
 * 保留泛称不在这里放行，避免把「博主说：我的操作是…」重新误判为成交。
 */
const EXPLICIT_FIRST_PERSON_EXECUTED_RE =
  /我(?:今天|早盘|盘中|尾盘|刚才|已经)?(?:买了|卖了|低吸了|加仓了|减仓了|清仓了|止盈了|止损了|割肉了|上车了|下车了|买了点|卖了点)/;

function hasExplicitFirstPersonExecutedTrade(text: string): boolean {
  return EXPLICIT_FIRST_PERSON_EXECUTED_RE.test(text);
}

/**
 * 这个位置是不是被否定了。
 *
 * **前后都看**（2026-11-19 审计）：
 *   - 「不建议去抄底」—— 否定在前面，中间隔着垫词
 *   - 「减仓？不减，继续拿」—— 否定在后面
 */
function isNegated(
  text: string,
  index: number,
  action: TradingAction,
  termEnd: number,
): boolean {
  const from = Math.max(0, index - NEGATION_WINDOW);
  const window = text.slice(from, index);
  const stripped = stripNegationFillers(window);
  if (NEGATIONS.some((neg) => stripped.endsWith(neg))) return true;
  if (action === "buy" || action === "sell") {
    if (BUY_SELL_NEGATION_PREFIXES.some((neg) => stripped.endsWith(neg))) return true;
  }

  // 后向否定：「减仓？不减」「买入？不要」
  // 从**这个词的后面**开始看 —— 「减仓？」的后缀在词之后。
  const to = Math.min(text.length, termEnd + NEGATION_WINDOW);
  const after = text.slice(termEnd, to);
  // 「买点也没出手」「这里没出手」= 根本没动手，抵消任何方向的买卖动作。
  // 单独的「没/不 + 出手/动手」不绑定买或卖，按通用否定处理。
  if (/^[\s？?！!，,、。；;：:]{0,2}(?:也|都|还|仍|并|均|就|又)?(?:没(?:有)?|不)\s*(?:出手|动手)/.test(after)) {
    return true;
  }
  const forward = after.match(NEGATION_FORWARD_RE);
  if (forward) {
    const verb = forward[1];
    // 没带动词（「不要」「不买」）一律算否定
    if (!verb) return true;
    // 后面的否定词要否定的是同一个动作
    if ((ACTION_NEGATION_VERBS[action] ?? []).includes(verb)) return true;
  }
  return false;
}

/** 去掉窗口尾部可能夹着的垫词（「不建议去」→ 「不建议」）。 */
function stripNegationFillers(window: string): string {
  let out = window;
  for (;;) {
    const next = out.replace(
      new RegExp(`(${NEGATION_FILLERS.join("|")})$`),
      "",
    );
    if (next === out) return out;
    out = next;
  }
}

/**
 * 后向否定：「？不减」「，不要买」。
 *
 * 只认紧跟在标点后的否定（中间不能隔别的词）——
 * 「减仓了，明天买回来」里的「买」不是否定。
 */
const NEGATION_FORWARD_RE = /^[\s？?！!，,、。；;：:]{0,2}(?:也|都|还|仍|并|均|就|又)?(?:不|没(?:有)?)\s*(买|卖|加|减|清|出|割|平)?/;

/**
 * 后向否定里的动词属于哪一类动作。
 *
 * 「减仓？不减」—— 减是卖出动作，「不减」否定的就是它 ✓
 */
const ACTION_NEGATION_VERBS: Record<string, string[]> = {
  buy: ["买", "加", "进", "补"],
  sell: ["卖", "减", "清", "出", "割", "平"],
};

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

/** 动作词前面不远处有没有未来指向词（「明日清仓」）。 */
function futureScopeBefore(text: string, index: number): boolean {
  const from = Math.max(0, index - FUTURE_WINDOW);
  const window = text.slice(from, index);
  const at = FUTURE_MARKERS.findIndex((marker) => {
    const pos = window.indexOf(marker);
    if (pos < 0) return false;
    const blocked = FUTURE_MARKER_BLOCKED_PREFIX[marker];
    if (blocked && window[pos - 1] === blocked) return false;
    return true;
  });
  if (at < 0) return false;
  // 未来指向词和动作词之间隔了句子/分句标点 → 不是同一句里的话。
  // 「今天开盘前先说思路。我的操作：早上低吸了北方华创」——
  // 前半句的计划词管不到后半句已经做掉的低吸（2026-11-20 复核）。
  const markerPos = window.indexOf(FUTURE_MARKERS[at]);
  const between = window.slice(markerPos);
  if (/[。，；！？、]/.test(between)) return false;
  return true;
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
/**
 * 裸「关注」在新闻与「关注度」语境里不是关注动作。
 *
 * 2026-11-21 盲标：「公司已关注到此事」「市场关注的中国光模块」
 * 「引发关注」全被判成 watch —— 这类是报道用语。
 */
function isNonWatchGuanzhu(text: string, at: number, term: string): boolean {
  if (term !== "关注") return false;
  const after = text.slice(at + 2, at + 6);
  if (/^(?:到|度|此事|该事|催化|者)/.test(after)) return true;
  const before = text.slice(Math.max(0, at - 6), at);
  return /(?:引发|受到|备受|市场|广泛|高度|社会|媒体|外界|公众|更多|颇受)$/.test(before);
}

function findTermHits(
  text: string,
  reference: Date,
  context?: string,
): TermHit[] {
  /**
   * 这一条（连同前文）有没有标的依据。
   *
   * 强动作（买入/卖出）必须有 —— 2026-11-19 审计：
   * 盘中判出的买卖里 69% 全文没有代码也没有股票名，
   * 「他不买，他买了就能拉红」这种被当成真买卖。
   *
   * 这里只回答「整条消息有没有任何标的」；具体每个买卖动作落到哪个
   * 标的上，由 paper-trading 的分句级绑定（tradeClauseRangeAt +
   * findTradeActionHits）决定，classification 只做买卖门的硬阈值。
   */
  const stockEvidence = hasStockReference(text, context);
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

  // 评级短语先占位 ——「维持买入评级」里的「买入」不是交易动作。
  for (const phrase of RATING_PHRASES) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(phrase, from);
      if (at === -1) break;
      from = at + 1;
      for (let i = at; i < at + phrase.length; i += 1) taken[i] = true;
    }
  }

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
      if (isNegated(text, at, action, at + term.length)) continue;
      // 问句是在问别人，不是自己的操作（「都卖了?」「有没有人抄底？」）
      if (isQuestionClauseAt(text, at)) continue;
      // 「早上加的」—— 单字动词后面跟着「的」，那是定语：说的是「早上加的
      // 那些」，不是现在要加。2026-12-16 平凡之路 14:47「神州信息早上加的可以T
      // 出去」因为一个「加」被判成买入，方向正好反了。
      //
      // 两条限制，缺一不可：
      //   - 只针对单字动词（买入、翘跌停这些成词的写法不算，它们有自己的意思）；
      //   - 动词前面没有第一人称。「我减的只剩0.5了」里的「减」是谓语，
      //     那是一笔真的卖出。
      if (
        (action === "buy" || action === "sell") &&
        term.length === 1 &&
        text[at + term.length] === "的" &&
        !hasFirstPersonSubjectBefore(text, at)
      ) {
        continue;
      }
      // 「追加关注 / 增加关注 / 更加关注」里的「加关注」只是子串巧合
      if (term === "加关注" && isJiaguanzhuInsideCompound(text, at)) continue;
      // 新闻语境的「关注到 / 关注度 / 引发关注」不是关注动作
      if (action === "watch" && isNonWatchGuanzhu(text, at, term)) continue;
      // 「公司还拿」「基金还拿着」说的是机构/公司，不是本人
      if (term === "还拿" || term === "还拿着" || term === "继续拿") {
        const before = text.slice(Math.max(0, at - 8), at);
        if (["公司", "基金", "机构", "股东", "高管", "北向", "外资", "主力"].some((p) => before.endsWith(p))) {
          continue;
        }
      }
      // 「空头持仓」「机构持仓」不是本人持仓
      if (term === "持仓") {
        if (POSITION_VISIBILITY_PHRASES.some((phrase) => {
          const at2 = text.indexOf(phrase);
          return at2 >= 0 && at >= at2 && at < at2 + phrase.length;
        })) {
          continue;
        }
        const before = text.slice(Math.max(0, at - 4), at);
        if (POSITION_NON_HOLDING_PREFIX.some((p) => before.endsWith(p))) continue;
      }
      // 「仓位管理」是经验，不算仓位状态
      if (
        action === "position" &&
        POSITION_DOCTRINE_TERMS.some((p) => {
          const at2 = text.indexOf(p);
          return at2 >= 0 && at >= at2 && at < at2 + p.length;
        })
      ) {
        continue;
      }
      // 单字「加 / 减」落在复合词里（加速 / 加息 / 减少 / 减持）不算动作
      if (!strong && term.length === 1 && isWeakTermCompound(text, at)) continue;
      // 「只要买入就赚钱」「如果站不稳就减仓」—— 假设/泛指，不是本人的操作
      if (
        (action === "buy" || action === "sell") &&
        hasConditionalMarkerBefore(text, at)
      ) {
        // A conditional action with an explicit target is still useful as a
        // plan, but it must never become an immediate paper order.
        // The subject may sit before a comma while the condition and action
        // sit after it: "冰山冷热，建议高开的话取关". Keep this a plan, but
        // allow a short nearby target window so the punctuation does not erase
        // the conditional context.
        if (hasStockInClause(text, at) || hasStockNear(text, at, 24)) {
          hits.push({
            start: at,
            end: at + term.length,
            action: "plan",
            term,
            strong,
            weight: 1,
          });
          for (let i = at; i < at + term.length; i += 1) taken[i] = true;
        }
        continue;
      }
      // 「原本是想着等尾盘减点慧博」—— 整句是想法，不是执行。
      if (
        (action === "buy" || action === "sell") &&
        hasPlanIntentBefore(text, at)
      ) {
        if (hasStockInClause(text, at) || hasStockNear(text, at, 24)) {
          hits.push({
            start: at,
            end: at + term.length,
            action: "plan",
            term,
            strong,
            weight: 1,
          });
          for (let i = at; i < at + term.length; i += 1) taken[i] = true;
        }
        continue;
      }
      // 意图词后面的买卖动作 → 改判成计划（「要减仓的思路」不是卖出）
      if (
        (action === "buy" || action === "sell") &&
        hasIntentMarkerBefore(text, at, at + term.length)
      ) {
        hits.push({
          start: at,
          end: at + term.length,
          action: "plan",
          term,
          strong,
          weight: 1,
        });
        for (let i = at; i < at + term.length; i += 1) taken[i] = true;
        continue;
      }
      if (!strong) {
        if (context) {
          // 上下文词：附近必须有计划/复盘类的词
          if (!hasContextNear(text, at, term, context)) continue;
        } else if (
          term.startsWith("去了") &&
          !(hasStockInClause(text, at) || stockAtStart(text.slice(at + term.length, at + term.length + 6)))
        ) {
          // 「去了」只有紧跟标的才是「仓位去了这只票」；否则是出行/去向。
          continue;
        } else if (term.length === 1 && !hasWeakActionEvidence(text, at, term)) {
          // 单字「加 / 减」还要有紧邻证据（数量 / 标的 / 价位 / 收尾）——
          // 只看「同句有股票」挡不住 `MLCC 加电感`、`加起来还大` 这类噪音。
          // 先看紧邻证据，再看句内标的：`我减了` 没有股票名也必须保留。
          continue;
        } else if (!hasStockInClause(text, at) && !hasWeakActionEvidence(text, at, term)) {
          // 非单字的弱信号：同一句里必须有股票指代。
          continue;
        }
      }
      for (let i = at; i < at + term.length; i += 1) taken[i] = true;

      // 「明日清仓」「明天买入」—— 说的是打算做，不是已经做了。
      // 强度动作（买卖）在未来指向词面前改判成盘前计划。
      const sellColloquial = SELL_COLLOQUIAL_TERMS.includes(term);
      const rescoped =
        strong &&
        !sellColloquial &&
        FUTURE_SCOPED_ACTIONS.includes(action) &&
        futureScopeBefore(text, at)
          ? { action: "plan" as TradingAction, weight: 1 }
          : { action, weight };

      // 强动作（买入/卖出）要有标的依据 —— 同句或前文里有股票才行。
      // 判完之后再看：「明日竞价买入」已经改判成计划了，不受这条约束。
      const isTrade = rescoped.action === "buy" || rescoped.action === "sell";
      if (strong && isTrade && !stockEvidence && !sellColloquial) continue;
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

  return suppressNoiseHits(text, hits).sort((a, b) => a.start - b.start);
}

/**
 * 这个动作是不是「本人已经成交」（2026-12-16）。
 *
 * 从 148 条人工改判里读出来的结论：一条买卖信号要同时满足四件事 ——
 * 施事是本人、断言是已成交、有具体标的、就在此刻。这里管前两件：
 *
 *   - **主语是别人**：句子点出了别的主语（大哥、木头姐、机器人、主力……），
 *     动作就属于那个主语，不是说话人的。
 *   - **前面是条件、纪律、方法或假设**：这类动作说的是一条规则
 *     （不破就…、按纪律…）、一种战法、一个猜测或者一堂课，
 *     不是一次已经发生的成交。
 *
 * 返回 "not-mine" 时命中作废，返回 "hypothesis" 时降级成经验。
 */
function personalTradeAssertion(
  text: string,
  hit: TermHit,
): "trade" | "not-mine" | "hypothesis" {
  const [clauseStart] = tradeClauseRangeAt(text, hit.start);
  const head = text.slice(clauseStart, hit.start);
  const speaker = SPEAKER_SUBJECT_MARKERS.some((marker) => head.includes(marker));
  if (!speaker) {
    const followed = FOLLOW_MARKERS.some((marker) => head.includes(marker));
    if (!followed && GENERIC_TRADE_SUBJECTS.some((word) => head.includes(word))) {
      return "not-mine";
    }
    // 条件和假设常常在**上一个**分句里（「27.88不破，趋势就没问题，反弹减」），
    // 只看分句看不到，所以这里往前读一小段。
    const window = text.slice(Math.max(0, hit.start - 48), hit.start);
    if (HYPOTHESIS_CONTEXT_MARKERS.some((marker) => window.includes(marker))) {
      return "hypothesis";
    }
  }
  return "trade";
}

/**
 * 把明显不是「本人交易动作」的命中剔掉。
 *
 * 盘中买卖最容易出这几种噪音（2026-11-19 审计）：
 *   - 券商界面截图（菜单栏「买入 卖出 撤单」、盘口「买1 13.51」）
 *   - 非 A 股标的（黄金、纳指、港股、期货）
 *   - 「兑现」的业绩义（「兑现业绩指引」不是卖出）
 *   - 第三人称（「他不买，他买了就能拉红」说的不是他自己）
 *   - 过去时（说的是昨天的事，归复盘，不归当日的买卖）
 */
function suppressNoiseHits(text: string, hits: TermHit[]): TermHit[] {
  // Buy and sell are semantic actions, not proof of a broker menu. A real
  // menu must contain several menu words and at least one UI control word.
  const brokerMenuWordCount = BROKER_MENU_WORDS.filter((word) =>
    text.includes(word),
  ).length;
  const brokerMenu =
    brokerMenuWordCount >= 3 &&
    BROKER_MENU_WORDS.slice(2).some((word) => text.includes(word));
  const brokerUi =
    BROKER_UI_MARKERS.some((marker) => text.includes(marker)) ||
    brokerMenu;
  // 行情软件截图：表头里的「持仓/均价/量比」是界面文字，不是本人持仓
  const screenshot =
    SCREENSHOT_MARKERS.filter((marker) => text.includes(marker)).length >= 2;
  const nonAShare =
    NON_A_SHARE_MARKERS.some((marker) => text.includes(marker)) &&
    !A_SHARE_MARKERS.some((marker) => text.includes(marker));
  const pastDay = PAST_DAY_MARKERS.some((marker) => text.includes(marker));
  const fulfillmentIsResult = FULFILLMENT_NON_SELL.some((marker) =>
    text.includes(marker),
  );
  const hasPlanOrReview = hits.some(
    (hit) => hit.action === "plan" || hit.action === "review",
  );

  return hits.filter((hit) => {
    // 截图里的仓位/板级词同样是界面文字
    if ((hit.action === "position" || hit.action === "board") && (brokerUi || screenshot)) {
      return false;
    }
    // 「有人集体减仓」「很多人只知道割肉」—— 泛指别人，不是本人操作
    // 施事是本人吗？条件/纪律/假设在前面吗？—— 只有这一处说了算，
    // 免得两套主语规则互相打架（「跟着大哥买」是本人的操作）。
    let assertion: "trade" | "not-mine" | "hypothesis" = "trade";
    if (hit.action === "sell" || hit.action === "buy") {
      assertion = personalTradeAssertion(text, hit);
      if (assertion === "not-mine") return false;
      const near = text.slice(Math.max(0, hit.start - 12), hit.start);
      if (NON_TRADE_VEHICLE_MARKERS.some((word) => near.includes(word))) return false;
    }
    if (hit.action !== "buy" && hit.action !== "sell") return true;
    // 前面是条件、纪律、方法或假设 —— 这不是一次成交，降级成经验。
    if (assertion === "hypothesis") {
      hit.action = "experience";
      return true;
    }
    // 券商界面/盘口截图
    if (brokerUi) return false;
    // 不是 A 股
    if (nonAShare) return false;
    // 「兑现业绩指引」不是卖出
    if (hit.term === "兑现" && fulfillmentIsResult) return false;
    // 第三人称的动作不是本人的
    const before = text[hit.start - 1];
    if (before && THIRD_PERSON_MARKERS.includes(before)) return false;
    // 说的是过去的事 → 归复盘。
    // 但消息本身带计划/复盘词（「早盘预案」「开盘前思路」）的不要改 ——
    // 「2026年11月19日早盘预案 / 指数：昨日收+0.09%」是计划，不是复盘。
    if (pastDay && !hasPlanOrReview) hit.action = "review";
    return true;
  });
}

/**
 * Position-aware buy/sell hits for downstream ledger binding.
 *
 * Classification decides whether a message passes the trade gate. Once it
 * does, the paper desk still needs to know which clause contains each action;
 * applying the message-level verdict to every stock would turn an unrelated
 * "买入" elsewhere in a long post into an order for every mentioned target.
 */
export function findTradeActionHits(
  rawText: string,
  ctx: SignalContext = {},
): TradeActionHit[] {
  const raw = normalizeHtmlWhitespace(rawText ?? "");
  if (!raw || isForeignSignalSpeaker(raw, ctx.channelName, ctx.kolNickname)) return [];
  if (hasUnverifiedMultiSpeakerLog(raw, ctx.channelName, ctx.kolNickname)) return [];
  const text = prepareSignalText(raw, ctx.channelName, ctx.kolNickname);
  if (!text.trim()) return [];
  return findTermHits(text, ctx.reference ?? new Date(), ctx.context)
    .filter((hit): hit is TermHit & { action: "buy" | "sell" } =>
      hit.action === "buy" || hit.action === "sell",
    )
    .map((hit) => ({
      start: hit.start,
      end: hit.end,
      action: hit.action,
      term: hit.term,
    }));
}

/**
 * 规则版本号。词表或门禁一改就要递增，写进每条分类结果里，
 * 这样"这条消息是按哪一版权重判的"永远可追溯。
 *
 * 2026-11-21  v2：加关注复合词门禁（追加/增加/更加/持续关注不再算 buy）。
 * 2026-11-21  v3：盲标 160 条后的第一轮修正 ——
 *   新增 experience 类别（经验/心得，召回率 0% → 有规则）；
 *   研报二档词收紧（「电话会」要上下文、「深度」要成词、新闻里「投资建议」不算）；
 *   去掉「一层/二层/三层」（研报「第一层逻辑」误判板异动）；
 *   关注/仓位/板异动的边界（关注到此事、截图表头、空头持仓、仓位管理）；
 *   问句判定补回被 tradeClauseRangeAt 切掉的句末问号；
 *   同词重复不再叠加权重。
 *
 * 2026-11-25  v5：
 *   1) 「了」从数量证据里移除 —— 它是体标记，不是量词
 *      （「力量衰减了」不再判卖出）；第一人称「我减了 / 我加了」单独作证据。
 *   2) 弱单字收紧：去掉「满 / 完 / 到 / 重 / 加 / 减」这类不成量的尾字，
 *      「今天加满班了」「加到微信聊」不再判买入。
 *   3) 新增体裁闸门：转述（博主说 / 转自 / 援引 / 原文 / 摘录 / 转发）、
 *      文档小节（核心结论 / 一句话结论 / 投资建议 / 风险提示 …）、
 *      开头的早评 / 午评 / 盘前思路 —— 整条判研报，采信正文里的买卖词。
 *   4) 去掉「补充策略」上下文里的裸「标的」，只保留带冒号的「标的：」。
 *
 * 2026-11-29  v6：
 *   规则与模拟盘共用正文预处理：遮掉 KOL 昵称头和引用块，避免把昵称里的
 *   「格尔」（如「全英格尔」）误认成股票「格尔软件」。正文中的真实标的不受影响。
 *
 * 2026-12-03  v8：
 *   1) 配置 KOL 昵称后，开头的明确异名发言人整条不属于任何信号。
 *   2) 卖方研报增加执业编号、投资建议/风险提示小节、团队署名等结构证据。
 *   3) 「半路0.5的先进数通」按仓位理解，0.5 不被误当成股价。
 *
 * 2026-12-03  v9：
 *   1) 买卖动作与股票按分句绑定，不再把消息级动作复制给正文里的所有股票。
 *   2) 条件计划先过条件闸门，不能因为同句出现「买入/卖出」就立即成交。
 *   3) 同一股票在同一消息出现方向冲突时不成交，写入按股票区分的复核记录。
 *
 * 2026-12-03 v10：
 *   1) 卖方机构标题、研报 PDF 与券商团队研究标题作为文档体裁证据。
 *   2) 研究文档优先于正文「标的：」计划；裸「标的」不再产生计划信号。
 *
 * 2026-12-03 v11：
 *   1) 裸「不」句尾疑问不再触发弱买入。
 *   2) 日期 + 「预期」作为盘前计划标题。
 *   3) 带明确标的的「如果/的话」条件动作只进计划，不成交。
 *   4) 价格/均线方法和冲高卖点、分歧低吸等节奏方法归个人经验。
 *   5) 「机器人板块」等题材短语不再绑定机器人 300024。
 *
 * 2026-12-08 v12：
 *   1) 第一人称只认已执行事实；「我的计划 / 我准备 / 我打算」不再压过盘前计划。
 *   2) 点位方法、条件止盈、先卸货后接回、明确不做交易动作等可复用表述归个人经验。
 *
 * 2026-12-09 v13：
 *   1) 未配置 KOL 昵称时，channelName 作为默认身份参与异名发言人过滤。
 *   2) “今日思路 / 减仓为主 / 冲高减仓 / 低吸做T”等计划语域优先于动作词。
 *   3) 删除“解套”和裸“我今天 / 我这边”这类不能证明本人成交的弱证据。
 *
 * 2026-12-09 v14：
 *   1) channelName 只用于遮签名，不再作为异名发言人的硬门禁身份。
 *   2) 补充策略、明日思路、早评、风险提示等栏目标题不再被当成发言人。
 *
 * 2026-12-09 v15：
 *   未配置 KOL 昵称时，多发言人且带聊天时间结构的整条消息无法确认本人，
 *   分类与模拟盘动作命中均直接返回空，不靠 channelName 猜测作者。
 *
 * 2026-12-16 v16/v17：
 *   说话人标签必须像名字；栏目体裁（早点/盘中/收盘/复盘/问题解答）优先于正文。
 *
 * 2026-12-16 v18：
 *   从 148 条人工改判里读出来的六类误判一次性落地 ——
 *   1) 没有问号的问句（对了吧 / 会不会 / 是不是）不再当成陈述；
 *   2) 群里的「提问 / 回答」整段遮罩，不再当成播主自己的操作；
 *   3) 主语是别人（大哥、木头姐、机器人、主力、盘面……）时，那一句的动作不是本人的；
 *   4) 条件、纪律、战法（不破就…、按纪律…、回踩后的买点）不再算成交；
 *   5) 否定与劝阻（没出手、不出手、不要着急抄底）不再算成交；
 *   6) 教学与假设（估计要买到一个亿了、9991的单子就买了好几笔）不再算成交。
 *
 *   实测（148 条人工改判）：假委托 47 → 27，漏判仍然是 1，
 *   两天的筛查（99 个频道 8567 条）被标记的消息 48 → 45，
 *   「正文说了本人成交、判定却不是买卖」这一类没有变多。
 *
 * 2026-12-16 v19：
 *   1) 单字动词后面跟着「的」是定语（早上加的那些），不是动作；动词前面
 *      有第一人称时不算定语（我减的只剩0.5了 是一笔卖出）。
 *   2) 整句是想法时是计划（原本是想着等尾盘减点慧博）—— 意图词和动作之间
 *      可以隔着别的词，所以要看整句，不能只看动作前面的窗口。
 *   3) 「是A还是B」是问句（这个位置是抄底还是割肉）。
 *   4) 动作没有标的时，标的取自上一句（东方海洋减仓 / 减三分之一）——
 *      这一条在模拟盘绑定成交标的时生效，不在分类里。
 *
 * 2026-12-18 v20：
 *   动作后紧跟的「没/不出手」是通用否定 —— 「买点也没出手」「这里没出手」表示
 *   根本没动手，即使前面命中「买点/买入」也要抵消，不再当成买入信号。
 */
export const SIGNAL_RULE_VERSION = "2026-12-30.v25";

/** 识别时的上下文：参考时间决定「即将到来的交易日」怎么算。 */
export interface SignalContext {
  /** 参考时间，默认取当前时间。传消息的发送时间更准。 */
  reference?: Date;
  /**
   * 前文 —— 同一频道前面几条消息。
   *
   * 「低吸了」「买了」这种省略标的的说法，标的往往在上一句里；
   * 判断「这条消息有没有标的依据」时要看它。
   */
  context?: string;
  /** 当前频道名；昵称不是正文，必须先于股票简称扫描遮掉。 */
  channelName?: string | null;
  /** 管理端配置的 KOL 昵称；为空时回退到 channelName。 */
  kolNickname?: string | null;
}

/**
 * 判断一条消息里有没有交易信号。
 * 返回 null 表示没有（或者弱到可以忽略）。
 */
/**
 * A KOL's structured stock-pool update: `名称[代码]----2026-12-21 09:49----动作`.
 *
 * Some KOLs (e.g. 无敌雷神) publish their book through a tool that emits this
 * exact line: the instrument name and code, a timestamp, and one of four
 * actions - 买入 (open), 增持 (add), 减持 (reduce), 移除 (remove/close). The
 * code is already in the message, so this is a high-confidence signal that
 * must not be lost to the free-text "增持/减持" vocabulary gaps (which only
 * cover 增持评级/减持评级 research ratings). Detect it before genre routing.
 */
/**
 * Conditional / plan phrases: the action depends on a condition, so it is a
 * plan, not an executed trade. Covers "不创新高/创新高...不卖/卖光",
 * "炸板就.../不炸就...", and generic "如果/假如/要是...就..." conditions.
 */
const CONDITIONAL_PLAN_RE =
  /(不创新高|创新高|炸板|不炸板|封板|如果|假如|要是|万一|跌破|不破)[^。；\n]{0,40}(不卖|卖光|就卖|就减|就清|继续锁仓|继续拿)/;

const STOCK_POOL_LINE_RE =
  /[一-龥A-Za-z0-9]{2,10}\s*\[[0-9]{6}\]\s*-{2,}[\s\S]*?-{2,}\s*(买入|增持|减持|移除)/;

function detectStockPoolUpdate(text: string): TradingSignal | null {
  const match = STOCK_POOL_LINE_RE.exec(text);
  if (!match) return null;
  const verb = match[1];
  const action: TradingAction =
    verb === "买入" || verb === "增持" ? "buy" : "sell";
  return {
    action,
    matched: [verb],
    confidence: 0.92,
    ruleVersion: SIGNAL_RULE_VERSION,
  };
}

export function detectTradingSignals(
  rawText: string,
  ctx: SignalContext = {},
): TradingSignal | null {
  const raw = normalizeHtmlWhitespace(rawText ?? "");
  if (!raw) return null;
  if (isForeignSignalSpeaker(raw, ctx.channelName, ctx.kolNickname)) return null;
  if (hasUnverifiedMultiSpeakerLog(raw, ctx.channelName, ctx.kolNickname)) return null;

  // 互动/回复类前缀、聊天记录昵称、回复引文 —— 整段换成等长空格，不删字符。
  //
  // 换空格而不是删掉，是因为命中位置直接拿去算高亮；删字符会让高亮整体错位。
  // 2026-11-21 全量实测：41,406 条消息带「昵称 + 完整时间戳」前缀，
  // 昵称里的「加油」「复盘哥」会被当成动作词。
  const text = prepareSignalText(raw, ctx.channelName, ctx.kolNickname);
  if (!text.trim()) return null;

  // 只有栏目名的空标题没有内容，不进任何一栏（严格全条匹配实测仅 1 条）。
  if (BARE_COLUMN_TITLE_RE.test(text)) return null;

  // A conditional / pre-market plan ("不创新高卖光", "炸板就减仓", "如果X就Y")
  // is not an executed trade: the action depends on a condition, so it is a
  // plan, not a sell that fires now.
  if (CONDITIONAL_PLAN_RE.test(text)) {
    return {
      action: "plan",
      matched: ["conditional_plan"],
      confidence: 0.85,
      ruleVersion: SIGNAL_RULE_VERSION,
    };
  }

  // A structured stock-pool line is an explicit book action, not a document.
  const stockPool = detectStockPoolUpdate(text);
  if (stockPool) return stockPool;

  // 体裁先定：别人的话、文档小节、早午评论，正文里的买卖词说的是文中的事。
  const genre = detectDocumentGenre(text);
  if (
    genre &&
    !(REPOST_GENRE_LABELS.includes(genre) && hasExplicitFirstPersonExecutedTrade(text))
  ) {
    return {
      action: "research",
      matched: [genre],
      confidence: 0.9,
      ruleVersion: SIGNAL_RULE_VERSION,
    };
  }

  // The column title says what the message is. A titled message does not
  // become a trade because its body mentions "低吸" or "止盈".
  const titleGenre = detectTitleLineGenre(text);
  if (titleGenre && !hasExplicitFirstPersonExecutedTrade(text)) {
    return {
      action: titleGenre.action,
      matched: [titleGenre.term],
      confidence: 0.85,
      ruleVersion: SIGNAL_RULE_VERSION,
    };
  }

  // 本人已经执行的整本清仓 / 空仓（无标的）：卖出全部持仓。
  // 放在体裁判定之后：研报 / 栏目标题里的「清仓」说的是文中的事；放在通用
  // 词表之前：词表要求强动作必须带标的，会把这类消息整条漏掉或判成 position。
  // 说话人门禁与引用/回复块遮罩已在上面（raw / text）做过，这里直接用遮罩后的正文。
  const emptyBook = matchEmptyBookClose(text, raw, {
    channelName: ctx.channelName,
    kolNickname: ctx.kolNickname,
  });
  if (emptyBook) {
    return {
      action: "sell",
      matched: [emptyBook],
      confidence: 0.9,
      ruleVersion: SIGNAL_RULE_VERSION,
    };
  }

  const research = detectResearchReport(text);

  // 签名/广告、退群发言 —— 不是交易动作。
  // 只压买卖：研报末尾带个「加微信」不该把整篇研报判没了。
  const isSignature = SIGNATURE_MARKERS.some((marker) => text.includes(marker));
  const isQuitGroup = QUIT_GROUP_MARKERS.some((marker) => text.includes(marker));

  const hits = findTermHits(text, ctx.reference ?? new Date(), ctx.context).filter(() => {
    // 签名/广告、退群发言 —— 里面的话不是交易动作（研报不受影响）
    if (isSignature || isQuitGroup) return false;
    return true;
  });
  const experienceEvidence = findExperienceEvidence(text);
  if (hits.length === 0) {
    // 没有动作命中，但可能是研报
    if (research) {
      return {
        action: "research",
        matched: research.matched,
        confidence: research.confidence,
        ruleVersion: SIGNAL_RULE_VERSION,
      };
    }
    if (experienceEvidence.length > 0) {
      return {
        action: "experience",
        matched: experienceEvidence,
        confidence: Math.round(Math.min(1, (experienceEvidence.length + 0.4) / 1.6) * 100) / 100,
        ruleVersion: SIGNAL_RULE_VERSION,
      };
    }
    return null;
  }

  const scores = new Map<TradingAction, number>();
  const matchedByAction = new Map<TradingAction, string[]>();

  // 同一个词重复出现只计一次权重 —— 「关注…关注…关注」不该把置信度刷到 1.0。
  const countedTerms = new Set<string>();
  for (const hit of hits) {
    const key = hit.action + ":" + hit.term;
    if (countedTerms.has(key)) continue;
    countedTerms.add(key);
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
  /** 本人实盘的措辞（第一称 + 操作）。 */
  const firstPerson = hasFirstPersonTrade(text);
  const tradeScore = (scores.get("buy") ?? 0) + (scores.get("sell") ?? 0);
  const hasExperienceInstruction = EXPERIENCE_INSTRUCTION_MARKERS.some((marker) =>
    text.includes(marker),
  );

  // A sell-side document is genre-first. Its body may contain "标的：" or
  // "历史经验", but neither turns a research report into a plan/experience.
  // A genuine first-person operation still falls through to the action path.
  if (research && !firstPerson) {
    return {
      action: "research",
      matched: research.matched,
      confidence: research.confidence,
      ruleVersion: SIGNAL_RULE_VERSION,
    };
  }

  // 计划语域是整段文本的断言类型，不能和“减仓”“低吸”这类动作词按权重相加。
  // 但明确的本人已执行事实优先：例如“我的操作：早上低吸了北方华创，仓位三成”。
  const planSemanticMatches = PLAN_SEMANTIC_TERMS.filter((term) => text.includes(term));
  const hasExecutedFirstPersonTrade =
    hasExplicitFirstPersonExecutedTrade(text) || (firstPerson && tradeScore > 0);
  if (planSemanticMatches.length > 0 && !hasExecutedFirstPersonTrade) {
    return {
      action: "plan",
      matched: planSemanticMatches,
      confidence: Math.round(
        Math.min(1, (planSemanticMatches.length + planScore + reviewScore) / 1.6) * 100,
      ) / 100,
      ruleVersion: SIGNAL_RULE_VERSION,
    };
  }

  /**
   * 计划/复盘什么时候压过买卖动作。
   *
   * 三种写法：
   *   - 「全天思路：低吸 600519」—— 标题带冒号 → 计划
   *   - 「【补充策略】今天减仓了华胜」—— 标签后面紧跟动作 → 卖出
   *   - 「11月19日（周四）开盘前思路 / 一、情绪与位置 …减仓…」——
   *     标题在开头、动作在正文里（隔得远）→ 整条是计划
   */
  const planIsHeading = !firstPerson && [...hits].some((hit) => {
    if (hit.action !== "plan" && hit.action !== "review") return false;
    if (isPlanHeading(text, hit.start, hit.term)) return true;
    // 标题在开头、动作隔得远 → 整条按计划算
    if (hit.start > PLAN_TITLE_MAX_CHARS) return false;
    const firstTrade = hits.find(
      (other) => other.action === "buy" || other.action === "sell",
    );
    if (!firstTrade) return true;
    return firstTrade.start - hit.start > PLAN_TITLE_MAX_CHARS;
  });

  // 计划/复盘作为**标题**时压过买卖动作 ——
  // 「全天思路：低吸 600519」说的是计划，不是今天的操作。
  if (reviewScore + planScore > 0 && planIsHeading) {
    const action: TradingAction = reviewScore >= planScore ? "review" : "plan";
    const total = reviewScore + planScore;
    return {
      action,
      matched: matchedByAction.get(action) ?? [],
      confidence: Math.round(Math.min(1, total / 1.6) * 100) / 100,
      ruleVersion: SIGNAL_RULE_VERSION,
    };
  }

  // 可复用经验优先于普通词表产生的买卖。
  // 「教了800次…不是买点」「我一般这种情况就减一半」讲的是方法，不是当日成交；
  // 但「我的操作：今天减仓了华胜」是第一人称实盘，必须继续归卖出。
  if (!firstPerson && experienceEvidence.length > 0) {
    return {
      action: "experience",
      matched: experienceEvidence,
      confidence: Math.round(Math.min(1, (experienceEvidence.length + 0.4) / 1.6) * 100) / 100,
      ruleVersion: SIGNAL_RULE_VERSION,
    };
  }

  // 本人实盘的措辞（「我的操作：…」）→ 买卖动作直接赢，
  // 不管消息多长、也不管前面有没有「思路」这类计划标题。
  if (firstPerson && tradeScore > 0) {
    const action: TradingAction = (scores.get("buy") ?? 0) >= (scores.get("sell") ?? 0)
      ? "buy"
      : "sell";
    return {
      action,
      matched: matchedByAction.get(action) ?? [],
      confidence: Math.round(Math.min(1, tradeScore / 1.6) * 100) / 100,
      ruleVersion: SIGNAL_RULE_VERSION,
    };
  }

  // 买卖动作压过研报 ——「【补充策略】今天减仓了华胜」是卖出，不是研报。
  // （但评级短语里的买卖词已经被压制，「维持买入评级」不会走到这里。）
  //
  // 例外：**本人实盘的措辞**优先。
  // 「我的操作：早上低吸了北方华创，仓位三成…」—— 长文、有股票名、有动作词，
  // 但它不是研报，是实盘记录（2026-11-20 复核）。
  // 反过来，研报/新闻里的动作词说的是文章内容，不该算本人的买卖。
  if (tradeScore > 0 && !(research && !firstPerson)) {
    const action: TradingAction = (scores.get("buy") ?? 0) >= (scores.get("sell") ?? 0)
      ? "buy"
      : "sell";
    return {
      action,
      matched: matchedByAction.get(action) ?? [],
      confidence: Math.round(Math.min(1, tradeScore / 1.6) * 100) / 100,
      ruleVersion: SIGNAL_RULE_VERSION,
    };
  }

  // 研报压过复盘/盘前计划 —— 研报不进盘前计划页。
  if (research) {
    return {
      action: "research",
      matched: research.matched,
      confidence: research.confidence,
      ruleVersion: SIGNAL_RULE_VERSION,
    };
  }

  // 个人经验 —— 讲的是「以后遇到这种情况该怎么做」，不是当日的成交。
  //
  // 优先级放在买卖/计划/研报之后、仓位/板异动之前：
  // 「我一般这种情况就减一半」是经验，不该进卖出入账；
  // 但「我的操作：今天减仓了华胜」是第一人称实盘，前面已经拦住了。
  const experienceHits = EXPERIENCE_MARKERS.filter((marker) => text.includes(marker));
  const positionDoctrine = POSITION_DOCTRINE_TERMS.filter((marker) => text.includes(marker));
  if (
    tradeScore === 0 &&
    reviewScore + planScore === 0 &&
    (experienceHits.length + positionDoctrine.length > 0 || hasExperienceInstruction)
  ) {
    const matched = experienceEvidence.length > 0
      ? experienceEvidence
      : [...experienceHits, ...positionDoctrine, ...EXPERIENCE_INSTRUCTION_MARKERS.filter((marker) => text.includes(marker))];
    return {
      action: "experience",
      matched,
      confidence: Math.round(Math.min(1, (matched.length + 0.4) / 1.6) * 100) / 100,
      ruleVersion: SIGNAL_RULE_VERSION,
    };
  }

  // 没有标题、又没有买卖动作的纯计划消息，照样归计划
  if (reviewScore + planScore > 0 && !planIsHeading) {
    const action: TradingAction = reviewScore >= planScore ? "review" : "plan";
    const total = reviewScore + planScore;
    if (tradeScore === 0) {
      return {
        action,
        matched: matchedByAction.get(action) ?? [],
        confidence: Math.round(Math.min(1, total / 1.6) * 100) / 100,
        ruleVersion: SIGNAL_RULE_VERSION,
      };
    }
  }

  // 「可以关注这类票…也可以是首板」—— 关注是结论，板级只是补充描述。
  // 有祈使式关注短语时，关注压过板异动/仓位。
  const watchImperative = (matchedByAction.get("watch") ?? []).some((term) =>
    WATCH_IMPERATIVE_TERMS.includes(term),
  );
  if (watchImperative && (scores.get("watch") ?? 0) > 0 && tradeScore === 0 && reviewScore + planScore === 0) {
    const watchScore = scores.get("watch") ?? 0;
    return {
      action: "watch",
      matched: matchedByAction.get("watch") ?? [],
      confidence: Math.round(Math.min(1, watchScore / 1.6) * 100) / 100,
      ruleVersion: SIGNAL_RULE_VERSION,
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
    ruleVersion: SIGNAL_RULE_VERSION,
  };
}

/**
 * 「本人已经把整本持仓卖光」的措辞 —— 没有标的，但动作是卖出全部持仓。
 *
 * 2026-12-30 实测：规则层把「我清仓了 / 已清仓 / 全部清仓 / 今天全清了 /
 * 都清了 / 全卖了 / 卖完了 / 清空 / 已空仓 / 空仓了 / 持仓全部清仓 / 持仓都卖出 /
 * 全部卖出 / 全部止盈 / 全部止损 / 一键清仓」全部漏掉或判成 position，
 * 而「宁波东力清仓了」因为带标的能判 sell。整本清仓是比单票清仓更强的
 * 卖出指令，模拟盘要按「全部持仓卖出」处理，不能因为句子里没有股票名就丢掉。
 *
 * 口径是**保守**的（owner 决定）：只认本人已经执行的整本清仓。
 *   - 条件句（如果跌破就清仓）、假设、未来计划（明天打算清仓）；
 *   - 提问（要不要清仓？）、劝别人（建议你清仓）、引用/转述他人（他说他清仓了）；
 *   - 否定（昨天没清仓）、泛指他人（大家都清仓了）；
 * 以上一律不算。判定复用现有的分句级工具，和带标的的卖出用同一套尺子。
 */

/**
 * 整本清仓的动作写法。范围词与动作词用扁平枚举，不用嵌套量词 ——
 * 嵌套可选组在长消息上会灾难性回溯（2026-12-30 实测）。
 *
 * 匹配的分支（顺序即优先级）：
 *   1. 「范围词 [时间副词] [全部/都] 动作词」：全部清仓 / 一键清仓 / 持仓全部清仓 /
 *      持仓都卖出 / 全部卖出 / 全部止盈 / 全部止损 / 全都清了 / 全卖了 / 卖完了 /
 *      今天全清了 / 已空仓 / 账户已空仓 / 都清了
 *   2. 「[时间副词] 动作词 了」：清仓了（我清仓了）/ 空仓了 / 清空了
 *   3. 裸「清空」：这个动词只有「全部卖光」一个意思，不带「了」也算。
 *
 * 裸的「清仓」「空仓」「今天空仓」不算 —— 它们更可能是栏目名或仓位状态，
 * 由通用词表按原口径处理（仍判 position）。「了」后面不能接「易 / 的」。
 */
// 「账户」不放进范围词：「账户清仓」是券商 App 的一键清仓按钮（OCR 常见），
// 只有「账户已空仓」「账户已经清仓」这种带完成体的写法才算本人的整本清仓。
const EMPTY_BOOK_SCOPE = "(?:全部|全都|整本|一键|仓位|持仓|手里的?票?|全|都)";
const EMPTY_BOOK_TIME = "(?:已经?|刚刚?|刚才|今天|早盘|盘中|尾盘)";
const EMPTY_BOOK_ACTION =
  "(?:清仓|清空|空仓|全清|清了|全卖|卖完|卖光|清完|卖出|止盈|止损)";
const EMPTY_BOOK_CLOSE_RE = new RegExp(
  // 1. 范围词 / 时间副词开头；「全 / 都」可单独出现在时间副词之后（都清了）
  `(?:${EMPTY_BOOK_SCOPE}${EMPTY_BOOK_TIME}?(?:全部|全都|全|都)?` +
    `|(?:我|账户)?${EMPTY_BOOK_TIME}(?:全部|全都|全|都)?)` +
    `(?:的|持仓)*${EMPTY_BOOK_ACTION}(?:了(?!易|的))?`
  // 2. 裸动作词 + 了
  + `|${EMPTY_BOOK_ACTION}了(?!易|的)`
  // 3. 裸「清空」
  + `|清空(?!易|的)`,
  "g",
);

/**
 * 已完成体。分两类：
 *   - 动作词本身表示「卖光」（清仓 / 清空 / 全清 / 全卖 / 卖完 / 卖光 / 清完 /
 *     卖出 / 止盈 / 止损）：带范围词、时间副词或「了」都算已执行；
 *   - 「空仓」是仓位状态词：必须带「了」（空仓了）或前面有「已 / 已经」
 *     （已空仓 / 账户已空仓）才算执行，裸的「今天空仓」是状态，不算。
 */
const EMPTY_BOOK_EXECUTED_RE =
  /(?:已经?|刚刚?|刚才|今天|早盘|盘中|尾盘|全部|全都|全|都|整本|一键|账户|仓位|持仓)[^\n。；;，,]{0,4}(?:清仓|清空|全清|清了|全卖|卖完|卖光|清完|卖出|止盈|止损)|(?:清仓|清空|全清|清了|全卖|卖完|卖光|清完|卖出|止盈|止损)了(?![易的])|(?:已经?|账户)[^\n。；;，,]{0,4}空仓|空仓了(?![易的])|^清空$|(?<![一-龥])清空(?![易的一-龥])|清空了(?![易的])/;

/** 还没做 / 不是本人：计划、假设、条件。 */
const EMPTY_BOOK_NOT_EXECUTED_RE =
  /(?:打算|准备|考虑|想|计划|预计|要不要|是否|能不能|该不该|建议|推荐|劝|应该|必须|需要|可以|不妨|最好|别忘了|记得|如果|假如|要是|万一|除非|倘若|等跌|等到|回踩|站稳|突破|跌破|不破|的话|明天|明日|次日|后天|盘前|明早)/;

/** 说的是过去的事（「昨天没清仓」），或根本没动手（「没清仓」「不清仓」）。 */
const EMPTY_BOOK_PAST_OR_NEGATED_RE =
  /(?:昨天|昨日|前天|昨晚|前晚|上周|第二天)[^\n。；;，,]{0,6}(?:清仓|清空|空仓|全清|全卖|卖完|卖光|清完|卖出|止盈|止损)|(?:没有?|并未|未|不|别|勿)[^\n。；;，,]{0,2}(?:清仓|清空|空仓|全清|全卖|卖完|卖光|清完|卖出|止盈|止损)/;

/** 讲的是「清仓」这个词本身（「清仓是一种纪律」）。 */
const EMPTY_BOOK_DOCTRINE_RE = /(?:清仓|空仓)(?:是|只是|就是|算|属于|是一种)/;

/** 清空的是自选 / 关注列表，不是持仓。 */
const EMPTY_BOOK_NON_HOLDING_RE = /(?:自选|关注列表|自选股|观察池|股票池|购物车|浏览记录)/;

/**
 * 券商 App 截图里的「已清仓 / 账户清仓」是 OCR 对菜单按钮或持仓栏的误读，
 * 不是频道主的清仓指令（2026-12-30 生产评估：32 条新增 sell 里 27 条是这类截图）。
 * 复用 suppressNoiseHits 的界面词表：出现菜单词 + 界面词、或多个截图栏目标题就整条排除。
 */
function isEmptyBookBrokerScreenshot(text: string): boolean {
  const menuWords = BROKER_MENU_WORDS.filter((word) => text.includes(word)).length;
  const screenshotColumns =
    SCREENSHOT_MARKERS.filter((marker) => text.includes(marker)).length >= 2;
  const brokerUi =
    BROKER_UI_MARKERS.some((marker) => text.includes(marker)) ||
    (menuWords >= 3 && BROKER_MENU_WORDS.slice(2).some((word) => text.includes(word)));
  return brokerUi || screenshotColumns;
}

/**
 * 短截图式文本（2026-12-30 owner 实测）：「[图片] 已清仓」「截图 已清仓」
 * 「已清仓（图片）」「持仓截图：已清仓」「仓位99.9% 已清仓」。
 *
 * 上面的券商截图门禁靠的是一长串菜单词，这种只有一两个词的短文本挡不住，
 * 而「已清仓」在这里是 OCR 从持仓栏 / 截图说明里读出来的，不是频道主在说
 * 自己清仓。只对**短文本**生效（<= EMPTY_BOOK_SHORT_SCREENSHOT_MAX_CHARS）：
 * 真正的本人陈述通常还会带别的解释性文字，不会被这条误伤。
 */
const EMPTY_BOOK_SHORT_SCREENSHOT_MAX_CHARS = 40;
const EMPTY_BOOK_IMAGE_MARK_RE =
  /\[图片\]|【图片】|\[图片\d*\]|【图\d*】|截图|（图片）|\(图片\)|图\s*\d+\s*[:：]|\[截图\]|【截图】/;
const EMPTY_BOOK_ACCOUNT_FIELD_RE =
  /仓位\s*\d+(?:\.\d+)?\s*%|总资产|可用金额|可取金额|持仓股|市值|盈亏|人民币账户|A股账户|A 股账户|持仓\/可用|成本\/现价|股票市值|冻结金额|资金余额|当日盈亏/;
function isEmptyBookShortScreenshot(text: string): boolean {
  const compact = text.replace(/\s+/g, "");
  if (compact.length > EMPTY_BOOK_SHORT_SCREENSHOT_MAX_CHARS) return false;
  return EMPTY_BOOK_IMAGE_MARK_RE.test(compact) || EMPTY_BOOK_ACCOUNT_FIELD_RE.test(compact);
}

/** 「【互动】昵称 时间」块里的内容是别人的发言，不是频道主的操作。 */
const EMPTY_BOOK_INTERACTION_HEAD_RE =
  /^\s*(?:【互动】|【群主】|【提问】|【回复】|【问答】)/;

/** 劝别人 / 泛指的说法（「抓紧机会就全部清仓」「有的只能清仓」「那就应该空仓」）。 */
const EMPTY_BOOK_GENERIC_RE =
  /(?:抓紧|抓住|机会就|就全|就该|应该|应当|只能|就能|有的|有些人|不妨|不如|最好|记得|务必|赶紧|趁着|趁)/;

/** 子句主语是公司 / 机构 / 产品（「美光科技…已经卖完了」说的是公司产能，不是本人）。 */
const EMPTY_BOOK_CORPORATE_SUBJECT_RE =
  /(?:公司|巨头|厂商|企业|集团|半导体|芯片|工厂|供应商|品牌|店铺|旗舰店|平台|产能|出货|售罄|供应)/;

/** 转述别人的话（「博主说：我清仓了」「老师说他清仓了」）。 */
const EMPTY_BOOK_REPORTED_SPEECH_RE =
  /(?:说|称|表示|透露|提到|写道|发文|回复道|强调|认为)[^\n。；;，,]{0,6}$|^(?:博主|老师|大佬|群主|他说|她说|据报道|传闻|听说)/;

/** 疑问：带「吗 / 没 / 不」的尾句，即使没有问号。 */
const EMPTY_BOOK_QUESTION_RE = /(?:吗|么|不|没|没有)[？?]?\s*$/;

/**
 * 整本清仓的发言人门禁需要的身份信息。
 *
 * 分类入口（signal-classification.ts）与模拟盘（paper-trading.ts）都能拿到
 * channelName 与 kolNickname；kolNickname 为空时只能用 channelName 核对。
 */
export interface EmptyBookSpeakerIdentity {
  channelName?: string | null;
  kolNickname?: string | null;
}

/**
 * 消息开头的发言人标签。
 *
 * - 裸昵称前缀：`SAM 卖完了` / `SAM\n卖完了`（采集器经常把换行存成字面量 `\n`）；
 * - 方括号包裹的昵称：`【SAM】卖完了` / `[SAM] 卖完了`；
 * - 带时间戳的头：`SAM 12-31 10:08 卖完了`；
 * - 开头 @ 提及他人：`@SAM 卖完了`。
 */
const EMPTY_BOOK_SPEAKER_HEAD_PATTERNS: readonly RegExp[] = [
  new RegExp(String.raw`^\s*(?:👑\s*)?[【\[]([^】\]\n]{1,24})[】\]]`),
  new RegExp(
    String.raw`^\s*(?:👑\s*)?([^\s/：:【】\[\]]{1,24})\s+${KOL_HEADER_TIMESTAMP}`,
  ),
  new RegExp(String.raw`^\s*(?:👑\s*)?([^\s/：:【】\[\]]{1,16})(?:\s|\\n|\\r)`),
  new RegExp(String.raw`^\s*[@＠]([^\s：:，,。；;！!？?]{1,16})`),
];

/**
 * 开头里出现这些字词就是一句话，不是另一个人的昵称。
 *
 * `我今天全清了 //@张三:…` 里的前半句不能当成发言人，否则本人的清仓会被误拦。
 */
const EMPTY_BOOK_LABEL_CLAUSE_MARKER_RE =
  /(?:我|你|他|她|它|咱|这|那|哪|了|在|是|也|和|与|就|但|又|还|很|更|最|不|没|要|会|能|可|被|把|给|让|从|到|对|为|以|于|及|或|而|今天|今日|明天|明日|昨天|昨日|前天|刚才|刚刚|现在|目前|今年|去年|明年|早盘|盘中|尾盘|盘前|盘后|上午|下午|晚上|凌晨|收盘|开盘|已经|清仓|清空|空仓|全清|全卖|卖完|卖光|卖出|卖了|买入|买进|买了|加仓|减仓|加了|减了|止盈|止损|割肉|落袋|兑现|持股|持仓|仓位|账户|操作|记录|实盘|复盘|策略|计划|笔记|汇总|如果|因为|所以|虽然|但是|而且|不过|这个|那个|什么|怎么|为什么|是不是|有没有|清了|空了)/;

/** 这些开头不是「另一个人」：时间词、人称代词、栏目名、持仓词。 */
const EMPTY_BOOK_NON_SPEAKER_LABELS = new Set([
  ...NON_SPEAKER_HEAD_LABELS,
  "我", "我的", "我的操作", "我的持仓", "本人", "自己",
  "你", "他", "她", "它", "我们", "你们", "他们",
  "操作", "持仓", "账户", "仓位", "实盘", "记录", "交割单",
  "今日操作", "今日持仓", "汇总", "笔记", "计划", "策略",
  "今天", "今日", "明天", "明日", "昨天", "昨日", "前天",
  "刚才", "刚刚", "现在", "目前", "今年", "去年", "明年",
  "早盘", "盘中", "尾盘", "盘前", "盘后", "上午", "下午",
  "晚上", "凌晨", "收盘", "开盘",
]);

function extractEmptyBookSpeakerLabel(rawText: string): string | null {
  for (const pattern of EMPTY_BOOK_SPEAKER_HEAD_PATTERNS) {
    const label = pattern.exec(rawText)?.[1]?.trim();
    if (!label) continue;
    if (NON_SPEAKER_HEAD_LABELS.has(normalizeSpeakerIdentity(label))) continue;
    if (EMPTY_BOOK_NON_SPEAKER_LABELS.has(normalizeSpeakerIdentity(label))) continue;
    if (!isSpeakerLabel(label)) continue;
    if (EMPTY_BOOK_LABEL_CLAUSE_MARKER_RE.test(label)) continue;
    return label;
  }
  return null;
}

function emptyBookOwnerIdentities(identity?: EmptyBookSpeakerIdentity): string[] {
  return [identity?.kolNickname, identity?.channelName]
    .map((value) => normalizeSpeakerIdentity(value?.trim() || ""))
    .filter((value) => value.length > 0);
}

function isOwnerEmptyBookLabel(label: string, identity?: EmptyBookSpeakerIdentity): boolean {
  const normalized = normalizeSpeakerIdentity(label);
  if (!normalized) return false;
  const owners = emptyBookOwnerIdentities(identity);
  // 没有任何可核对的本人身份（kolNickname 与 channelName 都空）：
  // 准确优先，有发言人标签就不得判整本清仓。
  if (owners.length === 0) return false;
  // #157 双向前缀匹配：头标签可能是昵称的前缀（趋势天际线的昵称是
  // 「梁永超 : A0770624070011」，头标签是「梁永超」），反过来昵称也可能只是
  // 头标签的前缀（实名认证尾巴被采集器丢掉）。两个方向都算本人。
  return owners.some(
    (owner) =>
      normalized === owner
      || normalized.startsWith(owner)
      || owner.startsWith(normalized),
  );
}

/** 整本清仓只认频道主本人：开头有其他人的昵称标签就不算。 */
function isForeignEmptyBookSpeaker(rawText: string, identity?: EmptyBookSpeakerIdentity): boolean {
  const label = extractEmptyBookSpeakerLabel(rawText);
  if (!label) return false;
  return !isOwnerEmptyBookLabel(label, identity);
}

/**
 * 发言人身份参考提示（#157）。
 *
 * 与 #148 的硬门禁不同：这里不拦消息，只给确认层一个参考信号 ——
 * 这条消息的发言人**看起来**是频道主本人（owner）、频道里的其他成员
 * （member）、无法判定（unknown），还是消息里根本没有发言人头
 * （no_header）。最终判定权在确认层模型；unknown 由确认层在落库前兜底
 * 成 unsure（进待确认队列），绝不 confirmed。
 */
export type SpeakerHint = "owner" | "member" | "unknown" | "no_header";

export interface SpeakerHintResult {
  hint: SpeakerHint;
  /** 识别到的原始发言人标签（未归一化），无头消息为 null。 */
  label: string | null;
}

/** 角色标签：头里挂「群主/讲师/老师」时，正文按频道主内容看（#157）。 */
const ROLE_SPEAKER_LABELS = new Set(["群主", "讲师", "老师"]);

/** 成员栏目名：标签后面跟的是成员发言（保留为 member，不进白名单）。 */
const MEMBER_COLUMN_LABELS = new Set(["互动", "交流", "股友互动", "訂閱"]);

/** OCR 截图类行首：宁可进待确认队列，也不当本人（#157）。 */
const OCR_SHOT_LABELS = new Set(["图片", "图片1", "图片2", "图片消息", "总资产", "资产", "pe(ttm)", "名称代码"]);

/** 头部 OCR 截图特征：出现这些就是「图片转出来的截图」，一律 unknown。 */
const OCR_SHOT_HEAD_RE =
  /(?:总资产|当日盈亏|资产分析|盈亏日历|持仓股|名称\/代码|清仓分析|交易记录|打板统计|图片\s*\d*]|图片\s*\d*】|\[图片\s*\d*\])/;

/** 机构/媒体署名尾巴：「中国半导体行业协会」「新京报」这类不是个人发言人。 */
const ORG_ATTRIBUTION_TAIL_RE =
  /(?:协会|学会|联合会|委员会|日报|时报|晚报|早报|新闻|通讯社|报社|电视台|电台|杂志|研究院)$/;

/** 语音转文字：听写内容无法确认发言人，一律 unknown。 */
const VOICE_TRANSCRIPT_RE = /(?:收到一条语音消息|语音转文字)/;

/** 微博/转发痕迹：来自外站的搬运，发言人无法确认。 */
const FORWARD_TRACE_RE = /(?:来自\s*\S+[^\n]{0,40}(?:已编辑|发布于)|显示原文|翻译自|的微博[:：]|de微博[:：]|\sX\s平台发文|平台发文称)/;

/** 提问/回答这类结构成对出现时，里面的内容是问答，不是发言人。 */
const QA_BLOCK_RE = /^提问[\s\S]*?回答/;

/**
 * #157 发言人提示的两步预处理：
 * 1. 采集器经常把换行存成字面量 \n：先还原成真换行（否则归一化把标签
 *    「补充解析\n」变成 补充解析n，结构白名单对不上）；
 * 2. 行首 Markdown 标题（## 缠中学禅：… / ## 股池更新）剥掉 # 前缀
 *    再取标签，## 本身是噪声不是人名。
 */
/** #157 发言人提示专用：同 extractEmptyBookSpeakerLabel，但不跳过
 * isSpeakerLabel 拒绝的 ASCII 标点人名（Mr.W）—— 它仍然不是自然人，
 * 但要返回标签让上层判 unknown，而不是当成 no_header。 */
function extractSpeakerLabelLoose(rawText: string): string | null {
  for (const pattern of EMPTY_BOOK_SPEAKER_HEAD_PATTERNS) {
    const label = pattern.exec(rawText)?.[1]?.trim();
    if (!label) continue;
    if (NON_SPEAKER_HEAD_LABELS.has(normalizeSpeakerIdentity(label))) continue;
    if (EMPTY_BOOK_NON_SPEAKER_LABELS.has(normalizeSpeakerIdentity(label))) continue;
    if (EMPTY_BOOK_LABEL_CLAUSE_MARKER_RE.test(label)) continue;
    return label;
  }
  return null;
}

function extractSpeakerLabelStripped(raw: string): string | null {
  // raw 已在 detectSpeakerHint 入口把字面量 \n / \r 还原成真换行；
  // 这里只负责剥行首 Markdown 标题。函数也保持幂等，方便直接单测。
  const unescaped = raw
    .split("\\n").join(String.fromCharCode(10))
    .split("\\r").join(String.fromCharCode(13));
  // 行首 Markdown 标题（## 股池更新 / ## 【壹霆】）剥掉 # 前缀再取标签。
  // 剥完若标签是裸 ## 标记、或行首是被白名单跳过的标题（## 股池更新），
  // 就逐行丢掉标题行重试（#157：## 是噪声，真值集里这类消息的实际发言人
  // 是标题行之后的真正头部，如 ## 股池更新\n\n阿蛮\n\n海能达…）。
  const stripped = unescaped.replace(/^\s*(#{1,6}\s+)+/, "");
  let cursor = stripped;
  for (let depth = 0; depth < 3; depth += 1) {
    const label = extractSpeakerLabelLoose(cursor);
    if (!label) break;
    // 裸 ## 标记、数字头（3\n…是行号不是人名）：丢掉这一行重试。
    // ASCII 标点的松散人名（Mr.W）照原样返回 —— 上层按 unknown 处理。
    if (!/^#+$/.test(label) && (isSpeakerLabel(label) || /[.\-_]/.test(label))) return label;
    const rest = cursor.replace(/^[^\n]*\n/, "");
    if (!rest || rest === cursor) break;
    cursor = rest;
  }
  return null;
}

function headSlice(text: string): string {
  return text.slice(0, 240);
}

/**
 * 给确认层的发言人身份参考。纯函数，不碰数据库，方便单测。
 *
 * 判读顺序有意从严到宽：
 *   1. 全文特征直接判 unknown（语音转文字 / OCR 截图 / 问答块），比标签优先；
 *   2. 抽行首标签（复用整本清仓那套头模式 + 结构白名单 + 子句标记）；
 *   3. 标签在 OCR 白名单 → unknown；成员栏目名 → member；
 *   4. 标签匹配本人身份（双向前缀）→ owner；
 *   5. 有标签但频道没配昵称 → unknown；配了昵称且不匹配 → member。
 * 没有标签 → no_header（正常流程，不当 unknown）。
 */
export function detectSpeakerHint(
  rawText: string,
  identity?: EmptyBookSpeakerIdentity,
): SpeakerHintResult {
  // 采集器经常把换行存成字面量 \n / \r（两个字符）：先还原一次，
  // 后面的 OCR 头测试、日期/机构检查、标签提取都按真换行工作。
  const raw = normalizeHtmlWhitespace(rawText ?? "")
    .split("\\n").join("\n")
    .split("\\r").join("\r");
  if (!raw.trim()) return { hint: "no_header", label: null };

  if (VOICE_TRANSCRIPT_RE.test(raw)) return { hint: "unknown", label: null };
  if (OCR_SHOT_HEAD_RE.test(headSlice(raw))) return { hint: "unknown", label: null };
  if (QA_BLOCK_RE.test(raw)) return { hint: "unknown", label: null };

  // 日期时间开头 + 机构署名转发（中国半导体行业协会：…）：正文是转载，
  // 发言人无法确认 → unknown（真值集 S049）。头三行里任何一行以机构
  // 署名收尾并带冒号都算。
  if (/^\s*20\d{2}[-/]\d{1,2}[-/]\d{1,2}/.test(raw)) {
    const headLines = headSlice(raw).split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 3);
    const hasOrgAttribution = headLines.some((line) => {
      const match = /^([^\s/：:【】\[\]]{2,24})[:：]/.exec(line);
      return match ? ORG_ATTRIBUTION_TAIL_RE.test(match[1]) : false;
    });
    if (hasOrgAttribution) return { hint: "unknown", label: null };
  }

  // 「【群主】：…」+ 外站搬运（X 平台发文 / 发布于 / 来自…已编辑）：
  // 角色标签提取不到（空子句），但搬运痕迹在 → 发言人无法确认 → unknown（S180）。
  if (/^\s*[【\[]?(?:群主|讲师|老师)[】\]]?\s*[:：]/.test(raw)
    && FORWARD_TRACE_RE.test(headSlice(raw))) {
    return { hint: "unknown", label: null };
  }

  // 「老师/群主/讲师」开头但后面直接跟评论（老师是会安慰人的）：
  // 这是成员在谈论频道主，发言人身份无法确认 → unknown。
  if (/^\s*(?:老师|群主|讲师)(?:是|在|说|讲|又|也|都|还|真|太|好|会|能|要|不|没|这|那|有|来|去|的)/.test(raw)) {
    return { hint: "unknown", label: null };
  }

  const label = extractSpeakerLabelStripped(raw);
  if (!label) return { hint: "no_header", label: null };
  const cleanLabel = label.replace(/\s+$/u, "");
  const normalized = normalizeSpeakerIdentity(cleanLabel);

  if (OCR_SHOT_LABELS.has(normalized)) return { hint: "unknown", label: cleanLabel };
  if (MEMBER_COLUMN_LABELS.has(normalized)) return { hint: "member", label: cleanLabel };
  // 「群主/讲师/老师」这类角色标签：头部明确挂角色时，正文按频道主内容处理
  // （真值集 S045/S086/S105 实测）；「群主：」+ 外站搬运（S180）由下面的
  // 转发痕迹分支兜住，不会靠角色标签误判成本人。
  if (ROLE_SPEAKER_LABELS.has(normalized)) {
    if (FORWARD_TRACE_RE.test(headSlice(raw))) return { hint: "unknown", label: cleanLabel };
    return { hint: "owner", label: cleanLabel };
  }
  if (isOwnerEmptyBookLabel(cleanLabel, identity)) return { hint: "owner", label: cleanLabel };
  const hasOwnerIdentity = emptyBookOwnerIdentities(identity).length > 0;
  // 归一化不到自然人的松散标签（如 Mr.W）：宁可进待确认队列。
  // 全角标点（：，。）已被 isSpeakerLabel 排除，这里只剩 ASCII 标点人名。
  if (/[.\-_]/.test(cleanLabel)) return { hint: "unknown", label: cleanLabel };
  // 机构/媒体署名（中国半导体行业协会：…）：正文是转载，发言人不是频道成员。
  if (ORG_ATTRIBUTION_TAIL_RE.test(cleanLabel)) return { hint: "unknown", label: cleanLabel };
  // 带转发痕迹的头（来自 XXX 已编辑/发布于/显示原文）：发言人无法确认。
  if (FORWARD_TRACE_RE.test(headSlice(raw))) return { hint: "unknown", label: cleanLabel };
  if (!hasOwnerIdentity) return { hint: "unknown", label: cleanLabel };
  return { hint: "member", label: cleanLabel };
}

/** 子句头里的 @ 提及（`@张三 清仓了`）同样不是本人在说自己的操作。 */
const EMPTY_BOOK_HEAD_MENTION_RE = /[@＠]([^\s：:，,。；;！!？?]{1,16})\s*[:：]?\s*$/;

function isForeignEmptyBookMention(head: string, identity?: EmptyBookSpeakerIdentity): boolean {
  const label = EMPTY_BOOK_HEAD_MENTION_RE.exec(head)?.[1];
  if (!label) return false;
  return !isOwnerEmptyBookLabel(label, identity);
}

/** 正文中间的「回复@X：…」—— 被引的是别人的话。 */
const EMPTY_BOOK_REPLY_AT_RE = /回复\s*[@＠][^\n：:]{1,24}\s*[:：]\s*/g;
/** 引用 / 转发块：`引用 某人：`。 */
const EMPTY_BOOK_QUOTE_SECTION_RE = /(?:引用|原文引用|转发)\s*([^\n：:]{1,24})\s*[:：]\s*/g;
/** 采集器把被引原文包成 `{reference=…}`。 */
const EMPTY_BOOK_REFERENCE_BLOCK_RE = /\{reference=/g;

/**
 * 引用门禁：回复@、引用/转发块、`{reference=…}`、`//@…` 尾巴
 * 里的内容整段不参与整本清仓匹配。
 *
 * 只换成等长空格，偏移不变；遮罩只会减少命中，
 * 不会在边界两侧拼出原文没有的词。
 */
function maskEmptyBookQuotedBlocks(text: string): string {
  const spans: Array<[number, number]> = [];
  const addToBlankLine = (start: number, contentStart: number) => {
    const blankLine = text.slice(contentStart).search(/\n\s*\n/);
    spans.push([start, blankLine >= 0 ? contentStart + blankLine : text.length]);
  };

  for (const pattern of [EMPTY_BOOK_REPLY_AT_RE, EMPTY_BOOK_QUOTE_SECTION_RE]) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      if (match[0].length === 0) {
        pattern.lastIndex += 1;
        continue;
      }
      const label = match[1]?.trim();
      // 引用块的标签必须像一个人名，否则只是正文里的一个词。
      if (label && !isSpeakerLabel(label)) continue;
      addToBlankLine(match.index, match.index + match[0].length);
    }
  }

  EMPTY_BOOK_REFERENCE_BLOCK_RE.lastIndex = 0;
  let reference: RegExpExecArray | null;
  while ((reference = EMPTY_BOOK_REFERENCE_BLOCK_RE.exec(text)) !== null) {
    const close = text.indexOf("}", reference.index + reference[0].length);
    spans.push([reference.index, close >= 0 ? close + 1 : text.length]);
  }

  const forwardTail = FORWARD_QUOTE_TAIL_RE.exec(text);
  if (forwardTail) spans.push([forwardTail.index, text.length]);

  if (spans.length === 0) return text;
  let out = text;
  for (const [start, end] of spans) out = maskRange(out, start, end);
  return out;
}

/**
 * 范围词被前一个词的尾巴粘住时，拼出来的不是原文里的词。
 *
 * `今年把网络安全全卖了` 里的 `安全` + `全卖了` 会被匹配成 `全全卖了`（生产实测）。
 * 只对单字范围词生效；`全部 / 全都` 这类双字范围词本身就是原文里的词。
 */
const EMPTY_BOOK_GLUED_SCOPE_COMPOUNDS = new Set([
  "安全", "完全", "保全", "健全", "成全", "周全", "十全",
  "万全", "齐全", "两全", "顾全", "求全", "双全",
  "首都", "成都", "京都", "大都", "定都", "古都", "名都",
  "商都", "瓷都", "煤都", "钢都", "雾都", "花都", "旧都",
  "故都", "国都", "迁都", "建都", "帝都", "魔都", "妖都",
  "霸都", "锡都", "铜都", "锂都", "水都", "山都",
]);

function isGluedEmptyBookScope(text: string, at: number, phrase: string): boolean {
  const head = phrase[0];
  if (head !== "全" && head !== "都") return false;
  const next = phrase[1];
  if (next === "部" || next === "都") return false;
  const previous = text[at - 1];
  if (!previous) return false;
  return EMPTY_BOOK_GLUED_SCOPE_COMPOUNDS.has(previous + head);
}

/**
 * 本人已经执行的整本清仓/空仓。返回命中的原文片段，用于 matched 与高亮。
 *
 * 两道门禁（#148，2026-12-31 生产误判）：
 *   1. 发言人门禁 —— 只认频道主本人（见 isForeignEmptyBookSpeaker）；
 *   2. 引用门禁 —— 回复@/引用块整段不参与匹配（见 maskEmptyBookQuotedBlocks），
 *      且命中片段必须在原文同偏移处逐字存在（遮罩不得拼词）。
 */
export function matchEmptyBookClose(
  text: string,
  rawText?: string,
  identity?: EmptyBookSpeakerIdentity,
): string | null {
  if (!text) return null;
  // 互动块 / 聊天记录开头的消息整条是别人的发言（前缀已被遮掉，所以看原文）。
  if (rawText && (EMPTY_BOOK_INTERACTION_HEAD_RE.test(rawText) || INTERACTION_PREFIX_RE.test(rawText))) {
    return null;
  }
  // 发言人门禁：群成员的发言不得判整本清仓。
  if (rawText && isForeignEmptyBookSpeaker(rawText, identity)) return null;
  // 引用门禁：被引的话整段遮掉（等长空格，偏移不变）。
  const source = maskEmptyBookQuotedBlocks(text);
  let match: RegExpExecArray | null;
  EMPTY_BOOK_CLOSE_RE.lastIndex = 0;
  while ((match = EMPTY_BOOK_CLOSE_RE.exec(source)) !== null) {
    // Every group in the pattern is optional, so a zero-length match must not
    // stall the loop (exec would return the same index forever).
    if (match[0].length === 0) {
      EMPTY_BOOK_CLOSE_RE.lastIndex += 1;
      continue;
    }
    const at = match.index;
    // 遮罩后的命中必须等价于在原文对应片段上的命中。
    // 拼出的词不算：从下一个字符重试，让被前一个词吞掉的那个范围词还有机会。
    if (isGluedEmptyBookScope(source, at, match[0])) {
      EMPTY_BOOK_CLOSE_RE.lastIndex = at + 1;
      continue;
    }
    if (
      rawText
      && rawText.length === source.length
      && rawText.slice(at, at + match[0].length) !== match[0]
    ) continue;
    const [start, end] = tradeClauseRangeAt(source, at);
    const head = source.slice(start, at);
    const clause = source.slice(start, end);
    const pastOrNegated = EMPTY_BOOK_PAST_OR_NEGATED_RE.test(clause);
    if (isConditionalTradeClause(source, start, end)) continue;
    if (isQuestionClauseAt(source, at)) continue;
    if (EMPTY_BOOK_QUESTION_RE.test(clause)) continue;
    if (isEmptyBookBrokerScreenshot(source)) continue;
    if (isEmptyBookShortScreenshot(source)) continue;
    if (hasPlanIntentBefore(source, at)) continue;
    if (hasIntentMarkerBefore(source, at, at + match[0].length)) continue;
    if (EMPTY_BOOK_NOT_EXECUTED_RE.test(head)) continue;
    if (EMPTY_BOOK_REPORTED_SPEECH_RE.test(head)) continue;
    if (EMPTY_BOOK_GENERIC_RE.test(head)) continue;
    // 「@某人：清仓了…」是回复别人的话，不是频道主在说自己的操作。
    if (/@[^\s：:]{1,16}[：:]\s*$/.test(head)) continue;
    if (isForeignEmptyBookMention(head, identity)) continue;
    if (EMPTY_BOOK_CORPORATE_SUBJECT_RE.test(head)) continue;
    if (pastOrNegated) continue;
    if (EMPTY_BOOK_DOCTRINE_RE.test(clause)) continue;
    if (EMPTY_BOOK_NON_HOLDING_RE.test(clause)) continue;
    if (THIRD_PERSON_MARKERS.some((m) => head.includes(m))) continue;
    if (GENERIC_TRADE_SUBJECTS.some((word) => head.includes(word))) continue;
    if (isNegated(source, at, "sell", at + match[0].length)) continue;
    if (futureScopeBefore(source, at)) continue;
    if (PAST_DAY_MARKERS.some((m) => clause.includes(m))) continue;
    if (!EMPTY_BOOK_EXECUTED_RE.test(clause)) continue;
    return match[0];
  }
  return null;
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
  // 与 detectTradingSignals 用同一套预处理，否则命中位置和高亮就会错位。
  const text = prepareSignalText(
    normalizeHtmlWhitespace(rawText ?? ""),
    ctx.channelName,
    ctx.kolNickname,
  );
  const reference = ctx.reference ?? new Date();
  const signal = detectTradingSignals(rawText, {
    reference,
    channelName: ctx.channelName,
    kolNickname: ctx.kolNickname,
    context: ctx.context,
  });
  if (!signal) return { ranges: [], signal: null };

  // 无标的的整本清仓不走通用词表（词表要求强动作必须带标的），单独高亮命中的片段。
  if (signal.action === "sell" && signal.matched.length === 1 && signal.confidence === 0.9) {
    const phrase = signal.matched[0] ?? "";
    const at = phrase ? text.indexOf(phrase) : -1;
    if (
      at >= 0
      && matchEmptyBookClose(text, normalizeHtmlWhitespace(rawText ?? ""), {
        channelName: ctx.channelName,
        kolNickname: ctx.kolNickname,
      }) === phrase
    ) {
      return { ranges: [{ start: at, end: at + phrase.length, action: "sell" }], signal };
    }
  }

  const hits = findTermHits(text, reference, ctx.context);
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
/**
 * Locate words behind a ledger decision without deciding the message again.
 */
export function findActionHighlightRanges(
  rawText: string,
  action: TradingAction,
  ctx: SignalContext = {},
): TradingHighlightRange[] {
  const text = prepareSignalText(
    normalizeHtmlWhitespace(rawText ?? ""),
    ctx.channelName,
    ctx.kolNickname,
  );
  const hits = findTermHits(text, ctx.reference ?? new Date(), ctx.context);
  const keep = isPlanAction(action)
    ? (hit: TermHit) => isPlanAction(hit.action)
    : (hit: TermHit) => hit.action === action;
  return hits
    .filter(keep)
    .map((hit) => ({ start: hit.start, end: hit.end, action: hit.action }));
}

export function isTradeAction(action: TradingAction): boolean {
  return action === "buy" || action === "sell";
}
