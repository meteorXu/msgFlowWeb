import assert from "node:assert/strict";
import test from "node:test";
import { detectTradingSignals } from "@/lib/trading-signal";

// 2026-12-15 23:01:24, channel 复盘哥 (cmxoty02q009cxixf6lx17x8o).
//
// The message is a plan for the next session ("【明日思路】"), but it was
// never classified: the sentence "围绕节点附近，题材有两样东西：" ends with a
// colon and was read as another person talking, so the message was dropped
// as a chat transcript that cannot be attributed.
const FUPAN_MESSAGE = `陈政光 2026-12-15 23:01:24
【明日思路】
承接盘中所讲过的。
现在亏钱效应是高位补跌，适当规避下就行，补跌过后适当开始找机会，先关注左侧。
如果接下来有节点，这次节点的级别可能高一些，值得重点观察。
围绕节点附近，题材有两样东西：
一是，节点当时的新强，成为节点时的主流共振引领。二是，节点之前的弱势方，节点企稳后跟随反弹。
第一点，新强方向需要时刻跟踪当时盘面强势的东西，但需要注意止跌剐蹭，就是，指数不是节点，有些板块强过明牌过又没成，则可能补跌。
所以，这个方向更适合快进快出，要提防节点没顺利走出来时的剐蹭。
从今天盘面来看，半导体，机器R可以跟踪。
前者有ETF好一些，后者暂时还没有辨识度核心，需要再观察观察，就是，那种混沌时期的主动引领，启动，还是前排，相对有价值。
第二点，昇腾高位今天集体加速补跌，估计明天或后天，跌停差不多开板后，才会有止跌机会。
需要注意的是，此时后面的昇腾就是止跌机会了，如同之前的短剧，虽然昇腾指数比短剧强一些，但刚开始预期别放的太高嘛。
参考之前短剧下跌时的阶段跌幅，当时相关个股普遍在36%以下多点，当时的人气股，芒5果超媒，华5是科技，上5海电影，等等，多翻翻他们的走势，这次的昇腾，也可以做类似参考。如华5胜天成等等。
指数层面，短期已经跟韩股出现两次的分离，上周五和今天，韩股大跌，A股都出现低开高走，后面如果再来一次，有可能走成真的。
就是说，虽然需要外盘的跌来衬托我们的强，但我们要走强同样需要外盘好些，他俩并不矛盾。因为尾盘走强，也能打消我们市场一部分的顾虑，才能放心去做多。
所以，当下还是按照震荡预期来看当下行情，适当留意外盘动向，用来观察潜在节点。节点时，留意新强跟随，超跌暂看昇腾。`;

// 2026-12-15 21:49:53, channel 大成路 (cmxordkca000wdwzxyhmwmvqi), the
// channel has the nickname 郦小七.
//
// The message is a plan for 12月16日 ("4、明天思路："), but the numbered
// headings ("1、指数：", "2、市场超短情绪数据：") were read as speakers and
// their blocks were masked, which took the whole body with them.
const DACHENG_MESSAGE = `郦小七 21:49:53
【老师】12月16日

1、指数：
今天上证指数地量低开小阳线，
箱体震荡。

明天上证指数震荡。

2、市场超短情绪数据：
涨停板40家，低位转冰点数据（40家以下，冰点；40-55，低位；55-70，中位；70-80，高位；80以上，沸点）；
跌停板31家，2连高位转冰点数据（3家以下，低位；3-5，中位；5-8，高位；8以上，冰点）；
开板率41%，2连高位数据；
涨跌家数指数2146点，中高位转中下位数据；
昨天连板指数涨幅-2.72%，大阴线，中修复转强分歧数据；
连板股7家，2连高位转冰点数据（8家以下，冰点；8-11，低位；11-14，中位；14-17，高位；17以上，沸点）；
连板晋级率7%，2连低位转冰点数据（20%以下，冰点；20%-35%，低位；35%-50%，中位；50%-70%，高位；70%以上，沸点）；
空间板为1个3板。
涨停板C位，机器人，2连。

3、市场超短情绪周期：
今天市场超短情绪定性为强分歧，
市场超短情绪周期定性为退潮期。

明天市场超短情绪继续分歧。

4、明天思路：
全部数据冰点，
退潮期确认。

高位股尽量回避，
做低位的。

题材方向，
机器人2连C位，
承接了华为的资金，
后面重点看。

连板节点梯队：
无。

三哥：
无。

焦点公司：
1、 首开股份，2板，机器人。机器人新一波行情的短线连板龙。老龙+低位+低价，符合市场近期选美标准。明天开盘要顶全场最大金额一字，5亿以上，确立地位。盘中若有分歧T板，可以关注。
2、 海马汽车，2板，汽车。老龙+低位+低价，和首开一样，符合市场近期选美标准。这股的看点是安贞门，明天会不会有反身性，锁仓继续往上做。超预期弱转强晋级关注。
3、 五洲新春，机器人，容量股。虽然今天走的弱于板块，但相对福莱上纬宇树，这是第一个日线过前高的容量股，并且正好上年线压力大可以解释。网红锁仓能稳住里面筹码，明天必须主动，才能拿回板块地位。
4、 华新精科，机器人，微盘高标。明天看有没有核，压单足够的反核可以跟随。`;

test("a plan is still a plan when the message has a colon at the end of a sentence", () => {
  const signal = detectTradingSignals(FUPAN_MESSAGE, {
    reference: new Date("2026-12-15T15:01:24.000Z"),
    channelName: "复盘哥",
  });
  assert.equal(signal?.action, "plan");
  assert.ok(signal?.matched.includes("明日思路"), signal?.matched.join(","));
});

test("a plan with numbered headings is not taken apart by the speaker mask", () => {
  const signal = detectTradingSignals(DACHENG_MESSAGE, {
    reference: new Date("2026-12-15T13:49:53.000Z"),
    channelName: "大成路",
    kolNickname: "郦小七",
  });
  assert.equal(signal?.action, "plan");
  assert.ok(signal?.matched.includes("明天思路"), signal?.matched.join(","));
});
