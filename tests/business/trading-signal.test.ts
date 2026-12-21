import assert from "node:assert/strict";
import test from "node:test";
import {
  TERM_ACTIONS,
  TERM_WEIGHTS,
  detectTradingSignals,
  findTradingHighlightRanges,
  isPlanAction,
  isTradeAction,
  isUpcomingTradingDay,
  SIGNAL_RULE_VERSION,
} from "@/lib/trading-signal";

test("an explicit buy is detected", () => {
  const signal = detectTradingSignals("今天买入北方华创 002371，成本 38.5");
  assert.ok(signal);
  assert.equal(signal?.action, "buy");
  assert.ok(signal?.matched.includes("买入"));
});

test("an explicit sell is detected", () => {
  const signal = detectTradingSignals("减仓 600519，兑现一部分");
  assert.ok(signal);
  assert.equal(signal?.action, "sell");
});

test("watch terms map to watch, not to a trade", () => {
  const signal = detectTradingSignals("降低关注度，先看看再说");
  assert.ok(signal);
  assert.equal(signal?.action, "watch");
  assert.equal(isTradeAction(signal!.action), false);
});

test("negation cancels the action", () => {
  assert.equal(detectTradingSignals("不加仓了"), null);
  assert.equal(detectTradingSignals("没买入"), null);
  assert.equal(detectTradingSignals("别追高"), null);
  assert.equal(detectTradingSignals("不再买"), null);
});

test("a trailing \u6ca1/\u4e0d + \u51fa\u624b negates the buy/sell term before it (2026-12-18 audit)", () => {
  // 帝凌枫 2026-12-15 15:23：「常山跌停，慧博的日内最低这种崩溃性买点也没出手」是没动手，不是买入。
  assert.equal(detectTradingSignals("这种崩溃性买点也没出手"), null);
  assert.equal(detectTradingSignals("慧博的日内最低这种崩溃性买点也没出手"), null);
  assert.equal(detectTradingSignals("慧博这里没出手"), null);
  assert.equal(detectTradingSignals("这个买点没出手"), null);
  // 不会误伤真实买入
  const real = detectTradingSignals("慧博云通买入一点");
  assert.equal(real?.action, "buy");
});

test("a bare 加 only counts when a stock is mentioned nearby", () => {
  // 有股票指代 -> 是信号
  const withStock = detectTradingSignals("加 600519");
  assert.ok(withStock);
  assert.equal(withStock?.action, "buy");

  // 没有股票指代 -> 是噪音
  assert.equal(detectTradingSignals("加个好友聊聊"), null);
  assert.equal(detectTradingSignals("今天加满班了"), null);
});

test("a bare 减 only counts when a stock is mentioned nearby", () => {
  const withStock = detectTradingSignals("减 002371 一点");
  assert.ok(withStock);
  assert.equal(withStock?.action, "sell");
  assert.equal(detectTradingSignals("减少废话"), null);
});

test("board language is its own category", () => {
  const signal = detectTradingSignals("这票首板了，明天看接力");
  assert.ok(signal);
  assert.equal(signal?.action, "board");
});

test("longer terms win over their single-character prefixes", () => {
  // 加仓 不应该被拆成 加
  const signal = detectTradingSignals("加仓 600519");
  assert.equal(signal?.action, "buy");
  assert.ok(signal?.matched.includes("加仓"));
  assert.ok(!signal?.matched.includes("加"));
});

test("plain market commentary is not a signal", () => {
  assert.equal(detectTradingSignals("今天大盘震荡，创业板指涨了 1.2%"), null);
  assert.equal(detectTradingSignals("北向资金净流入 30 亿"), null);
});

test("highlight ranges point at the matched word", () => {
  const text = "今天买入北方华创 002371";
  const { ranges, signal } = findTradingHighlightRanges(text);
  assert.ok(signal);
  assert.ok(ranges.length > 0);
  const hit = ranges[0];
  assert.equal(text.slice(hit.start, hit.end), "买入");
});

test("highlight offsets survive whitespace normalization", () => {
  // 调用方会用同一套 normalizeHtmlWhitespace 计算偏移，偏移必须对得上
  const text = "买入  600519   加仓";
  const { ranges } = findTradingHighlightRanges(text);
  assert.ok(ranges.length > 0);
  for (const range of ranges) {
    assert.ok(range.start >= 0 && range.end <= text.length);
  }
});

test("半路 counts as a buy and 取关 as a sell", () => {
  // 「半路」= 半路买入（涨了一段才上车）；「取关」= 全部卖出
  assert.equal(detectTradingSignals("半路进了 600519")?.action, "buy");
  assert.equal(detectTradingSignals("取关走人，002371 清了")?.action, "sell");
});


test("every term in the vocabulary has an action mapping", () => {
  // 踩过的坑：把「半路」「取关」加进词表却忘了加 action 映射，
  // 它们就被当成"仓位"类，方向整个反了。
  const missing = Object.keys(TERM_WEIGHTS).filter(
    (term) => !TERM_ACTIONS[term],
  );
  assert.deepEqual(missing, []);
});

// --- 复盘 / 盘前计划 ---------------------------------------------------

test("明日思路 is a plan, not an intraday trade", () => {
  const signal = detectTradingSignals("明日思路：低吸北方华创 002371");
  assert.ok(signal);
  assert.equal(signal?.action, "plan");
  assert.ok(signal?.matched.includes("明日思路"));
});

test("a plan marker outranks the intraday trade inside it", () => {
  // 「明日思路：明天买入 600519」说的是计划，不是今天的操作。
  // 判成买入会让人以为已经成交。
  const signal = detectTradingSignals("明日思路：明天买入 600519");
  assert.equal(signal?.action, "plan");
});

test("复盘 is its own category", () => {
  const signal = detectTradingSignals("今日复盘：大盘缩量，题材轮动加快");
  assert.ok(signal);
  assert.equal(signal?.action, "review");
});

test("every plan heading the group uses is recognized", () => {
  for (const phrase of [
    "明日思路",
    "明日计划",
    "明天思路",
    "全天思路",
  ]) {
    const signal = detectTradingSignals(`${phrase}：低吸 600519`);
    assert.ok(signal, `${phrase} 应该被识别`);
    assert.equal(signal?.action, "plan", `${phrase} 应该归到盘前计划`);
  }
  // 「复盘」是回头看，单独一档
  assert.equal(detectTradingSignals("复盘：低吸 600519")?.action, "review");
  // 「盘前思路」开头是早间评论体裁，不是本人的计划（v5 体裁闸门）
  assert.equal(detectTradingSignals("盘前思路：低吸 600519")?.action, "research");
});

test("a bare 策略 needs a plan context to count", () => {
  // 单独的「策略」说明不了什么
  assert.equal(detectTradingSignals("这个策略不错"), null);
  // 有上下文才算盘前计划
  assert.equal(detectTradingSignals("明日策略：低吸 600519")?.action, "plan");
});

test("a plan message is not counted as a trade action", () => {
  // 当日买卖操作那一栏只收真的买卖
  const signal = detectTradingSignals("明日计划：明天卖出 600519");
  assert.equal(signal?.action, "plan");
  assert.equal(isTradeAction(signal!.action), false);
});

test("an intraday trade without a plan marker stays a trade", () => {
  assert.equal(detectTradingSignals("今天买入 600519")?.action, "buy");
  // 「明天看接力」不是盘前计划 —— 只是顺口提了一句明天
  assert.equal(detectTradingSignals("这票首板了，明天看接力")?.action, "board");
});

test("plan highlights point at the plan words", () => {
  const text = "明日思路：明天买入 600519";
  const { ranges, signal } = findTradingHighlightRanges(text);
  assert.equal(signal?.action, "plan");
  assert.ok(ranges.length > 0);
  assert.equal(text.slice(ranges[0].start, ranges[0].end), "明日思路");
});

// --- 周几思路 / 标的 / 日期+策略 ----------------------------------------

// 参考时间：2026-11-09 22:16 北京 = 14:16 UTC
const REF_1109_2216 = new Date("2026-11-09T14:16:00Z");
// 2026-11-10 00:11 北京 = 2026-11-09 16:11 UTC
const REF_1110_0011 = new Date("2026-11-09T16:11:00Z");

test("周X思路 is a plan", () => {
  const signal = detectTradingSignals("周二思路 订阅 本轮情绪上升小周期", {
    reference: REF_1110_0011,
  });
  assert.equal(signal?.action, "plan");
});

test("周X计划 and 周X打法 are plans, 周X复盘 is a review", () => {
  assert.equal(detectTradingSignals("周三计划 本周节奏", { reference: REF_1109_2216 })?.action, "plan");
  assert.equal(detectTradingSignals("周五打法 本周节奏", { reference: REF_1109_2216 })?.action, "plan");
  assert.equal(detectTradingSignals("周末复盘 本周节奏", { reference: REF_1109_2216 })?.action, "review");
});

test("标的：xxx starts a plan list", () => {
  const signal = detectTradingSignals(
    "晚上简单说两句。标的：阳光照明，围绕恐慌杀跌略低于预期",
    { reference: REF_1109_2216 },
  );
  assert.equal(signal?.action, "plan");
});

test("a bare 标的 in intraday chatter is not a plan", () => {
  assert.equal(detectTradingSignals("这个标的不错，走出来了"), null);
});

test("11.10 策略 is a plan for the upcoming session", () => {
  const signal = detectTradingSignals(
    "23:35 2026年11月9日 23:35 11.10 策略 1. 闽发尾盘抢跑说明资金还是很畏惧七板的高度",
    { reference: REF_1109_2216 },
  );
  assert.equal(signal?.action, "plan");
});

test("11月10日 策略 is a plan too", () => {
  const signal = detectTradingSignals("11月10日 策略 明天重点看二进三梯队", {
    reference: REF_1109_2216,
  });
  assert.equal(signal?.action, "plan");
});

test("the posting timestamp is not mistaken for a plan date", () => {
  // 「2026年11月9日 23:35」后面跟的是时间，不是计划词
  const signal = detectTradingSignals("2026年11月9日 23:35 今天大盘震荡", {
    reference: REF_1109_2216,
  });
  assert.notEqual(signal?.action, "plan");
});

test("a date in the past is a review, not a plan", () => {
  // 11.05 已经过去了
  const signal = detectTradingSignals("11.05 策略 上周做的", { reference: REF_1109_2216 });
  assert.notEqual(signal?.action, "plan");
});

test("a future marker turns a trade into a plan", () => {
  assert.equal(detectTradingSignals("明日清仓即可", { reference: REF_1109_2216 })?.action, "plan");
  assert.equal(detectTradingSignals("明天买入 600519", { reference: REF_1109_2216 })?.action, "plan");
  // 但「今天买入」还是已经成交的动作
  assert.equal(detectTradingSignals("今天买入 600519", { reference: REF_1109_2216 })?.action, "buy");
});

test("board talk is not re-scoped by a future marker", () => {
  assert.equal(
    detectTradingSignals("这票首板了，明天看接力", { reference: REF_1109_2216 })?.action,
    "board",
  );
});

test("isUpcomingTradingDay only accepts the next few days", () => {
  const ref = new Date("2026-11-09T08:00:00Z"); // 11-09 16:00 北京
  assert.equal(isUpcomingTradingDay({ month: 11, day: 9 }, ref), true);
  assert.equal(isUpcomingTradingDay({ month: 11, day: 10 }, ref), true);
  assert.equal(isUpcomingTradingDay({ month: 11, day: 12 }, ref), true);
  assert.equal(isUpcomingTradingDay({ month: 11, day: 13 }, ref), false);
  assert.equal(isUpcomingTradingDay({ month: 11, day: 5 }, ref), false);
  // 跨年：12-30 说的「1.2」指的是下一年
  const dec = new Date("2026-12-30T08:00:00Z");
  assert.equal(isUpcomingTradingDay({ month: 1, day: 2 }, dec), true);
});

test("吸了 / 回补 are buy signals", () => {
  // 2026-11-10 09:50「吸了一点点隧原科技」
  // 注意：买卖这类强动作必须**有标的依据**（同句或前文里有股票），
  // 否则「他买了就能拉红」这种也会被当成买卖。
  assert.equal(detectTradingSignals("吸了一点点北方华创")?.action, "buy");
  assert.equal(detectTradingSignals("回补了一点仓位 北方华创")?.action, "buy");
});

test("减一半 is a sell signal", () => {
  // 2026-11-10 09:33「乐鑫科技减一半」
  assert.equal(detectTradingSignals("乐鑫科技减一半")?.action, "sell");
  assert.equal(detectTradingSignals("沐曦减了一半")?.action, "sell");
});

test("买点 / 短线关注 are buy signals", () => {
  // 「这里有个买点」没有标的 —— 不算买卖了（见「强动作要有标的依据」）
  assert.equal(detectTradingSignals("这里有个买点"), null);
  assert.equal(detectTradingSignals("这里有个买点 北方华创")?.action, "buy");
  assert.equal(detectTradingSignals("三维tx，慈文cm 短线关注")?.action, "buy");
});

test("加到 X 成 and 进 X% are buy signals", () => {
  assert.equal(detectTradingSignals("加到三成")?.action, "buy");
  assert.equal(detectTradingSignals("精智达进20%")?.action, "buy");
});

test("加到 and 进 only count when a position follows", () => {
  // 「加到微信」「进步」不是交易动作
  assert.equal(detectTradingSignals("加到微信聊"), null);
  assert.equal(detectTradingSignals("今天进步很大"), null);
});

test("单独一个 s 是卖出（龙江交通，5.12 s）", () => {
  // 2026-11-18 11:15：群里只发「龙江交通，5.12 s」，s = sell，属于确定信号
  const signal = detectTradingSignals("龙江交通，5.12 s");
  assert.ok(signal);
  assert.equal(signal?.action, "sell");
  assert.ok(signal?.matched.includes("s"));
});

test("s 必须独立成词：3s / ST / RS 不算卖出", () => {
  assert.equal(detectTradingSignals("北方华创 002371，3s"), null);
  assert.equal(detectTradingSignals("北方华创 002371，ST板块"), null);
  assert.equal(detectTradingSignals("北方华创 002371，RS排名靠前"), null);
});

test("链接里的 s 不算卖出", () => {
  // 平台对链接最敏感 —— 链接里的 s 不能被当成卖出信号
  assert.equal(
    detectTradingSignals("北方华创 002371，详情看 https://x.com/s 这个页面"),
    null,
  );
});

test("没有股票指代的 s 不算卖出", () => {
  // 「今天就 s 了」—— 今天国际 是个真股票，但「今天」在句中不是标的
  assert.equal(detectTradingSignals("今天就 s 了"), null);
});

test("翘跌停是买入（跌停价买进去）", () => {
  // 2026-11-19 10:21「跌停翘了浙文影业」—— 跌停撬开就是跌停价买入
  const signal = detectTradingSignals("【老师】跌停翘了浙文影业。");
  assert.ok(signal);
  assert.equal(signal?.action, "buy");
  assert.ok(signal?.matched.some((w) => w.includes("跌停翘")));
});

test("翘跌停的各种写法都算买入", () => {
  // 买卖强动作要有标的依据 —— 所以每条都带个股票名
  for (const text of [
    "翘跌停的核心是九阳股份",
    "浙文影业跌停翘了",
    "已经翘了跌停 浙文影业",
    "跌停撬开了 浙文影业",
  ]) {
    const signal = detectTradingSignals(text);
    assert.equal(signal?.action, "buy", text);
  }
});

test("研报类消息被认出来（不进盘前计划/盘中交易/盘后复盘）", () => {
  // 用户给的例子（2026-11-19）
  const samples = [
    "【天风医药杨松团队】和黄医药：索乐匹尼布双适应症获批，HMPL-A830临床前疗效突出\n事件：11月19日，公司索乐匹尼布获国家药监局批准上市",
    "【中信证券互联网&新零售】满帮集团（YMM.N）2026Q3业绩速览\n核心财务：2026Q3，公司实现营收35.86亿元（yoy 6.8%）",
    "🔥【国金商社】弱市下韧性十足，继续推荐酒店板块\n📈我们继续看好推荐酒店，预计酒店是明年增长确定性最高的板块之一。",
    "【国泰海通计算机】广立：助力国产芯片自立自强",
    "兔宝宝深度报告： 板材龙头穿越周期，高质量经营再现长期价值",
    "#拼多多26Q3业绩速览：国际业务增长与商业化兑现的再平衡",
  ];
  for (const text of samples) {
    const signal = detectTradingSignals(text);
    assert.equal(signal?.action, "research", text.slice(0, 24));
  }
});

test("研报不是买卖信号也不是盘前计划", () => {
  // 研报里写「买入评级」「目标价」—— 那不是交易动作
  const signal = detectTradingSignals("【天风证券】某某：维持买入评级，目标价 30 元，盈利预测上调");
  assert.equal(signal?.action, "research");
  assert.equal(isTradeAction(signal!.action), false);
  assert.equal(isPlanAction(signal!.action), false);
});

test("日常聊天里的「等研报出来」不算研报", () => {
  // 二档词单独出现有歧义，要两个才认
  assert.equal(detectTradingSignals("等研报出来再看吧"), null);
  assert.equal(detectTradingSignals("这只票评级很高啊"), null);
});


// ===== 2026-11-20 信号去噪回归（基于 286,594 条全量语料实测） =====

test("复合词里的「加/减」不当买卖（加速 / 加息 / 加油 / 加自选）", () => {
  assert.equal(detectTradingSignals("谐波减速器方向不错 中际旭创"), null);
  assert.equal(detectTradingSignals("2月加息对市场影响"), null);
  assert.equal(detectTradingSignals("中际旭创加油"), null);
  assert.equal(detectTradingSignals("把600519加自选"), null);
  assert.equal(detectTradingSignals("PCB 板块加速 沪电股份"), null);
  assert.equal(detectTradingSignals("大股东减持 宁德时代"), null);
});

test("复合词不影响同一条消息里真正的动作", () => {
  const signal = detectTradingSignals("混天绫今日调仓 继续加大光 加仓 300308");
  assert.equal(signal?.action, "buy");
});

test("聊天记录前缀（昵称 + 日期时间）不参与判定", () => {
  // 纯前缀：昵称里的「加油」「复盘」不能当动作
  assert.equal(detectTradingSignals("果果要加油呀 2026-06-10 14:57:47"), null);
  assert.equal(detectTradingSignals("复盘哥牛肉铺的小迷弟 2026-11-19 10:21:59"), null);
  // 前缀 + 正文：正文照常判定
  const signal = detectTradingSignals("李朋 2026-11-02 14:44:06 今天买入北方华创");
  assert.equal(signal?.action, "buy");
});

test("回复引文里的动作不算播主本人的", () => {
  assert.equal(
    detectTradingSignals("聚焦买最：这里找不到好的出手点了 回复：如果是那种情况，那就只能当成套利预期了"),
    null,
  );
});

test("问句不算自己的操作", () => {
  assert.equal(detectTradingSignals("益通-5%有没有人抄底？"), null);
  assert.equal(detectTradingSignals("都卖了?"), null);
  assert.equal(detectTradingSignals("这个位置要不要减仓呢？"), null);
});

test("只有栏目名的空标题不进任何一栏", () => {
  assert.equal(detectTradingSignals("【补充策略】"), null);
  assert.equal(detectTradingSignals("#早评"), null);
  // 短但有信息量的标题要保留
  assert.equal(detectTradingSignals("【宏柏新材重点更新】"), null);
});

test("真信号不能被去噪规则误伤", () => {
  for (const [text, action] of [
    ["今天买入北方华创", "buy"],
    ["加 600519", "buy"],
    ["减 002371 一点", "sell"],
    ["乐鑫科技减一半", "sell"],
    ["我半路了0.5成同花顺", "buy"],
  ] as const) {
    const signal = detectTradingSignals(text);
    assert.equal(signal?.action, action, text);
  }
});

// 已知缺口（记入 docs/KOL_SIGNAL_TAXONOMY_AUDIT_2026-11-20.md 待确认）：
// 股票表里 240 只 ST/*ST 股的简称被前缀挡住（ST联光 → 「联光」认不出），
// 「继续加联光」「加闻泰」这类靠股票名确认的弱信号会漏。
// 是否建立「去 ST 前缀别名表」需要人工确认风险（「美丽」「海王」这类词会撞日常用语）。
test("已知缺口：ST 股简称当前认不出（等别名策略确认后再放开）", () => {
  assert.equal(detectTradingSignals("继续加联光"), null);
  assert.equal(detectTradingSignals("加闻泰"), null);
});

test("高亮与判定同源，偏移不会因为前缀遮蔽而错位", () => {
  const raw = "李朋 2026-11-02 14:44:06 今天买入北方华创";
  const { ranges, signal } = findTradingHighlightRanges(raw);
  assert.equal(signal?.action, "buy");
  assert.ok(ranges.length > 0);
  const first = ranges[0]!;
  assert.equal(raw.slice(first.start, first.end), "买入");
});

test("回复引文跨句、无空格前缀都能遮住", () => {
  // 引文中间夹句号，块首标签在更早的一句 —— 2026-11-21 实测 5 条漏网
  assert.equal(
    detectTradingSignals(
      "李朋 2026-10-27 22:39:31阿布不要怕卖飞：是不是9月28日抄底右脚的策略。反复绝望只有利好不信走出大阳线才行？回复：下降趋势，如果指望高开企稳，通常都是反复几次后才容易成功。",
    ),
    null,
  );
  // 反问句 + 空回复
  assert.equal(
    detectTradingSignals("李朋 2026-10-30 14:41:01空待有击框架里每颗球：明哥尾盘是买点吗？指数etf回复："),
    null,
  );
  // 尾部只有 +1 的附和
  assert.equal(
    detectTradingSignals(
      "李朋 2026-11-02 23:02:57正观正念：有看好信心的接力短剧，前提是相信大势明天继续修复；更稳妥的看分歧力度合理分歧低吸博弈终完美做趋势回复：+1",
    ),
    null,
  );
  // 本人正文不能因为带「回复@」就被整条挖空
  const signal = detectTradingSignals("回复@张三：我今天买入北方华创");
  assert.equal(signal?.action, "buy");
});

test("加息次数里的「加」不是加仓（连加三次息 / 加两次息）", () => {
  assert.equal(detectTradingSignals("美联储恐连加三次息"), null);
  assert.equal(detectTradingSignals("加两次息"), null);
  // 加仓用法不受影响
  assert.equal(detectTradingSignals("加 600519")?.action, "buy");
  assert.equal(detectTradingSignals("金安国纪跌停加一笔")?.action, "buy");
});

test("「减的只剩」「减半」「减三分之一」都是卖出", () => {
  for (const text of [
    "芯原股份我减的只剩0.5了",
    "华正新C减半",
    "光智KJ找高点减三分之一",
    "华是科J先减一下，底仓持有",
  ]) {
    assert.equal(detectTradingSignals(text)?.action, "sell", text);
  }
});

test("改判类别与规则类别对齐（含个人经验）", async () => {
  const mod = await import("@/lib/signal-overrides");
  assert.equal(mod.OVERRIDE_KINDS.length, 10);
  for (const kind of ["buy","sell","plan","review","watch","position","board","research","experience","noise"]) {
    assert.equal(mod.isOverrideKind(kind), true, kind);
  }
  assert.equal(mod.OVERRIDE_KIND_LABELS.experience, "个人经验");
  assert.equal(mod.isOverrideKind("nonsense"), false);
});

test("「加关注」只在独立出现时算动作，追加/增加/更加关注是关注度描述", () => {
  // 2026-11-21 全量复核：词表的「加关注」是子串匹配，
  // 「追加关注度后就先观望」「更加关注业绩确定性」被判成买入。
  assert.notEqual(detectTradingSignals("长鑫科技追加关注度后就先观望吧")?.action, "buy");
  assert.notEqual(detectTradingSignals("关注度分明，该追加关注度的时候也会建议追加")?.action, "buy");
  assert.notEqual(detectTradingSignals("9月更加关注业绩确定性，10月看技术升级")?.action, "buy");
  assert.notEqual(detectTradingSignals("持续关注半导体设备订单变化")?.action, "buy");
  // 独立用法不受影响
  // 2026-11-21 业务确认：「加关注」是关注动作，不是成交（旧断言写成了 buy）。
  assert.equal(detectTradingSignals("大家可以先加关注极米科技")?.action, "watch");
});

test("取消/降低关注不吃「加关注」的买入判定", () => {
  for (const text of [
    "锐捷网络开盘时建议降低关注度",
    "紫光股份冲高时考虑取关",
    "先取消关注，等回踩再看",
  ]) {
    assert.notEqual(detectTradingSignals(text)?.action, "buy", text);
  }
});

test("每条判定都带规则版本号，便于追溯是按哪版权重算的", () => {
  // 版本号跟随词表/门禁一起递增；改了规则却没改版本，回溯就会失效。
  for (const text of [
    "今天买入北方华创 002371",
    "明日思路：明天低吸 600519",
    "大家可以先加关注极米科技",
  ]) {
    const signal = detectTradingSignals(text);
    assert.ok(signal, text);
    assert.match(signal.ruleVersion, /^\d{4}-\d{2}-\d{2}\.v\d+$/, text);
  }
});

test("v4 regression: colloquial sells, plans, and reusable experience stay separate", () => {
  const cases = [
    ["今天反抽明天全剁完。", "sell"],
    ["明天都抓紧剁蛋跑路", "sell"],
    ["明天减仓", "plan"],
    ["教了800次了下跌中枢不是买点", "experience"],
    ["我的操作：今天减仓了华胜", "sell"],
    ["仓位管理最重要，我一般分三笔", "experience"],
    ["学会这个方法，后面就知道怎么处理", "experience"],
  ] as const;

  for (const [text, action] of cases) {
    const signal = detectTradingSignals(text);
    assert.equal(signal?.action, action, text);
    assert.equal(signal?.ruleVersion, SIGNAL_RULE_VERSION, text);
  }
});

test("v4 regression: interface text, market summaries, news, and quoted chatter are not trades", () => {
  for (const text of [
    "原来都是这样子能看到我持仓",
    "给大家总结一下 今日涨停：华胜天成",
    "每日经济新闻：AI岗位薪酬涨幅超30%",
    "电话会上说的",
  ]) {
    assert.equal(detectTradingSignals(text), null, text);
  }
});

test("v4 regression: a review heading still wins over incidental trade words", () => {
  const signal = detectTradingSignals("【补充策略】指数冲高回落，午评：注意节奏");
  assert.equal(signal?.action, "review");
  assert.equal(signal?.ruleVersion, SIGNAL_RULE_VERSION);
  assert.equal(detectTradingSignals("暂时观察")?.action, "watch");
});

test("v4 regression: QA blocks and reply quotes never become the author's trade", () => {
  for (const text of [
    "问：明天要减仓吗？答：明天减仓",
    "问：今天买入了吗？答：今天买入了北方华创",
    "张三：明天要减仓吗？回复：",
  ]) {
    const signal = detectTradingSignals(text);
    assert.notEqual(signal?.action, "buy", text);
    assert.notEqual(signal?.action, "sell", text);
    assert.notEqual(signal?.action, "plan", text);
  }
});

test("v4 regression: weak one-character trades need assertion evidence", () => {
  assert.equal(detectTradingSignals("力量衰减了"), null);
  assert.equal(detectTradingSignals("我减了")?.action, "sell");
  assert.equal(detectTradingSignals("华胜天成减0.5成")?.action, "sell");
  assert.equal(detectTradingSignals("加个机器人"), null);
  assert.equal(detectTradingSignals("加 600519")?.action, "buy");
  assert.equal(detectTradingSignals("我加了一点")?.action, "buy");
});

test("v4 regression: 加关注 is watch, while compound attention phrases are never buy", () => {
  assert.equal(detectTradingSignals("加关注")?.action, "watch");
  for (const text of [
    "追加关注",
    "增加关注",
    "更加关注业绩确定性",
    "持续关注半导体设备订单变化",
  ]) {
    assert.notEqual(detectTradingSignals(text)?.action, "buy", text);
  }
});

test("v5: 转述体裁整条判研报 —— 文中的买卖不是本人成交", () => {
  for (const text of [
    "博主说：明天买入北方华创",
    "转自某某：今天减仓了华胜",
    "援引券商观点：建议买入北方华创",
    "原文：明日思路，低吸 600519",
    "摘录：今天减仓了华胜",
    "【转自某群】：明天加仓北方华创",
    "博主说：我的操作是早上低吸北方华创",
  ]) {
    const signal = detectTradingSignals(text);
    assert.equal(signal?.action, "research", text);
    assert.equal(signal?.ruleVersion, SIGNAL_RULE_VERSION, text);
  }
});

test("v5: 文档小节标题与早午评论开头判研报", () => {
  for (const text of [
    "核心结论：建议买入北方华创",
    "一句话结论：低吸 600519",
    "投资建议：买入北方华创",
    "风险提示：注意回撤风险，减仓",
    "早评：低吸 600519",
    "午评：减仓华胜",
  ]) {
    assert.equal(detectTradingSignals(text)?.action, "research", text);
  }
});

test("v5: 体裁闸门不能误伤第一人称实盘和真正的计划/复盘标题", () => {
  assert.equal(
    detectTradingSignals("我的操作：早上低吸了北方华创，仓位三成")?.action,
    "buy",
  );
  assert.equal(detectTradingSignals("明日思路：低吸 600519")?.action, "plan");
  assert.equal(
    detectTradingSignals("【补充策略】指数冲高回落，午评：注意节奏")?.action,
    "review",
  );
});

test("v5: 裸「标的」不再是计划证据，带冒号的「标的：」仍然是", () => {
  assert.equal(detectTradingSignals("这个标的走势不错"), null);
  assert.equal(detectTradingSignals("明日补充策略，标的看看")?.action, "plan");
  assert.equal(detectTradingSignals("补充策略：标的：北方华创 600519")?.action, "plan");
});

test("v6: 频道名作为签名回退时不会喂给股票简称匹配", () => {
  // 频道名“星星奶爸”整体遮掉，不能被拆成“星星”再匹配到“星星科技”。
  const s1 = detectTradingSignals("星星奶爸 11-29 09:10\n今天买入北方华创 002371", { channelName: "星星奶爸" });
  assert.equal(s1?.action, "buy");
  assert.equal(detectTradingSignals("星星奶爸 11-29 09:10", { channelName: "星星奶爸" }), null);
});

test("v6: 自定义 KOL 昵称整体遮掉，频道名同时遮掉", () => {
  const s1 = detectTradingSignals("全英格尔 11-27 14:30\n今天买入北方华创 002371", { channelName: "财经安妮", kolNickname: "全英格尔" });
  assert.equal(s1?.action, "buy");
  assert.equal(detectTradingSignals("全英格尔 11-27 14:30", { channelName: "财经安妮", kolNickname: "全英格尔" }), null);
});

test("v6: 昵称里含动作词也不会被当成买卖动作", () => {
  const s = detectTradingSignals("加油 11-29 09:10\n今天买入北方华创 002371", { channelName: "加油" });
  assert.equal(s?.action, "buy");
  assert.equal(detectTradingSignals("加油 11-29 09:10", { channelName: "加油" }), null);
});

test("v7: 两字股票简称紧贴价格时仍能提供标的证据", () => {
  // 2026-11-27 10:01 / 10:02，频道 cmvpfpf33000jmh2uizxzcoky 的真实消息。
  assert.equal(detectTradingSignals("北投3.42左右卖出")?.action, "sell");
  assert.equal(detectTradingSignals("利欧3.65左右卖出")?.action, "sell");
  assert.equal(detectTradingSignals("利欧 3.65左右卖出")?.action, "sell");
});

test("v7: 两字简称回退不把常用词和闲聊当成股票", () => {
  assert.equal(detectTradingSignals("今天就 3.65 s 了"), null);
  assert.equal(detectTradingSignals("加个好友 3.65 聊聊"), null);
});

test("量词买入 买一笔/买一点 召回（2026-12-16 买一笔：康力源 漏判）", () => {
  const buy = detectTradingSignals("买一笔：康力源");
  assert.equal(buy?.action, "buy");
  assert.ok(buy?.matched.includes("买一笔"));
  const sell = detectTradingSignals("卖一笔：先进数通");
  assert.equal(sell?.action, "sell");
  assert.ok(sell?.matched.includes("卖一笔"));
  const dot = detectTradingSignals("买一点贵州茅台");
  assert.equal(dot?.action, "buy");
});

test("「去了X」= 仓位流向这只票，仅紧邻标的时判买入", () => {
  const trade = detectTradingSignals("我去了蘅东光");
  assert.equal(trade?.action, "buy");
  assert.ok(trade?.matched.some((m) => m.startsWith("去了")));
  // 出行/去向不是买入
  assert.equal(detectTradingSignals("他去了北京")?.action ?? null, null);
  assert.equal(detectTradingSignals("我去了趟医院")?.action ?? null, null);
});


test("structured stock-pool update: 买入/增持 map to buy, 减持/移除 map to sell", () => {
  const cases: Array<[string, string]> = [
    ["股池更新\n无敌雷神\n五洲新春[603667]----2026-12-21 09:49----增持", "buy"],
    ["股池更新\n无敌雷神\n五洲新春[603667]----2026-12-18 09:47----买入", "buy"],
    ["股池更新\n无敌雷神\n光洋股份[002708]----2026-12-15 11:06----移除", "sell"],
    ["股池更新\n无敌雷神\n神州信息[000555]----2026-12-9 09:50----减持", "sell"],
  ];
  for (const [text, expected] of cases) {
    const signal = detectTradingSignals(text, { channelName: "无敌雷神" });
    assert.ok(signal, `expected a signal for: ${text}`);
    assert.equal(signal.action, expected, `wrong action for: ${text}`);
  }
});


test("conditional / pre-market plan phrases classify as plan, not sell", () => {
  const cases = [
    "康力源稳妥的直接竞价减，今天原则创新高不卖。不创新高卖光。精锻科技也一样",
    "华东我早上也加了，你们如果炸板就减，不炸板就继续锁仓",
    "如果跌破5日线就清仓",
  ];
  for (const text of cases) {
    const signal = detectTradingSignals(text, { channelName: "财经安妮" });
    assert.equal(signal?.action, "plan", `expected plan for: ${text.slice(0, 20)}`);
  }
});

test("an ordinary sell is not turned into a plan by the conditional guard", () => {
  const signal = detectTradingSignals("二六三统一减1/3把", { channelName: "财经安妮" });
  assert.equal(signal?.action, "sell");
});


test("板卖完 is an explicit full sell, 说完/看完 are not sells", () => {
  const sell = detectTradingSignals("西安饮食板卖完", { channelName: "财经安妮" });
  assert.equal(sell?.action, "sell");
  assert.ok(sell?.matched.includes("板卖完"));

  for (const text of ["我说完了", "看完了研报"]) {
    const s = detectTradingSignals(text, { channelName: "财经安妮" });
    assert.notEqual(s?.action, "sell", `${text} must not be a sell`);
  }
});

