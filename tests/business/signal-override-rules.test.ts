import assert from "node:assert/strict";
import test from "node:test";
import { detectTradingSignals } from "@/lib/trading-signal";

/**
 * The 148 manual overrides are the textbook of the rules: every one of them
 * is a message a human had to correct. On 2026-12-16 they were read as one
 * class of failure - the rules read "there is an action word" as "this is
 * the person's own executed action", while a signal needs all four of
 *   the subject being the person + the assertion being completed
 *   + a target + the present moment.
 *
 * Every case below is a real message from the production corpus, with the
 * correction a human made. A rule that cannot keep these out of the paper
 * desk is making money out of nothing.
 */

function isTrade(text: string): boolean {
  const signal = detectTradingSignals(text);
  return signal?.action === "buy" || signal?.action === "sell";
}

test("a question without a question mark is not a trade", () => {
  // 问句里的动作是问别人，不是自己做了。
  assert.equal(
    isTrade("【群主】好当家虽然小亏，旋极总是加仓加对了吧[发呆]"),
    false,
  );
  assert.equal(
    isTrade("又4700?，从东方海洋卖出的中银烟台会不会都买德龙"),
    false,
  );
});

test("a question mark still wins", () => {
  assert.equal(isTrade("北方华创 600519 买了吗？"), false);
});

test("the questions and answers of the group are not the speaker", () => {
  assert.equal(
    isTrade(
      ["提问", "", "回答", "", "逸趣闲人 : 主要是纳斯达克指数下跌的时间和空间都还远远不够。",
       "答：人性总是在乐观中更乐观，在悲观中更悲观。"].join("\n"),
    ),
    false,
  );
  assert.equal(
    isTrade(
      ["提问", "", "回答", "", "冷月弯刀 : 散户的思维，这些大资金根本不太可能短期做T的。",
       "答：就目前这个位置，早晚要有人割肉。"].join("\n"),
    ),
    false,
  );
});

test("another person's action is not the speaker's action", () => {
  assert.equal(isTrade("对，大哥出手了"), false);
  assert.equal(isTrade("木头姐大韭菜地板剁蛋英伟达，去接盘了克劳德"), false);
  assert.equal(isTrade("他们集体减仓了"), false);
});

test("a condition or a discipline is not an execution", () => {
  // 条件在第一个分句，动作在第二个分句 —— 只看分句看不到条件。
  assert.equal(isTrade("27.88不破，趋势就没问题，反弹减"), false);
  assert.equal(isTrade("竞价破了20日线直接走了就会好很多"), false);
  assert.equal(isTrade("华胜天成如果急杀到10日线，可以低吸"), false);
});

test("a method, a guess or a lesson is not an execution", () => {
  assert.equal(
    isTrade(
      "神州信息竞价的时候9991的单子就买了好几笔，开盘的时候又加了2笔9991的单子，所以估计要买到一个亿了",
    ),
    false,
  );
  assert.equal(
    isTrade("固态电池，厦钨新能，可以等回踩后的战法买点信号：看是否出现买点"),
    false,
  );
});

test("a warning is not an action", () => {
  assert.equal(isTrade("今天不好出手就没出手"), false);
  assert.equal(
    isTrade("今天不要着急抄底 手里有的可以拿着就行。红的还不少呢，银之杰，金安国际。"),
    false,
  );
});

test("the speaker's own trades are still trades", () => {
  // The rules must not be tightened into silence.
  assert.equal(isTrade("今天买入北方华创 002371，成本 38.5"), true);
  assert.equal(isTrade("减仓 600519，兑现一部分"), true);
  assert.equal(isTrade("我今天把光迅卖了"), true);
  assert.equal(isTrade("加仓五洲新春"), true);
  // Following somebody else is still the speaker's own action.
  assert.equal(isTrade("今天跟着大哥买了北方华创 002371"), true);
});
