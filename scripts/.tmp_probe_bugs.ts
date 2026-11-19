import { detectTradingSignals } from "../src/lib/trading-signal";
const cases = ["收盘前_买入", "11.18 周三 晚间思路", "11.18 周三思路", "【补充策略】今天减仓了华胜", "补充策略", "【群主】买点正规理财吧", "我准备退群了，选择离场", "买了新易盛，第二天跑了", "他不买，他买了就能拉红", "套着吧，等解套", "【互动】潜伏的学徒 11:36 张明敏", "李白交流号（禁止加好友）：明天低吸", "明日竞价买入", "今天买入北方华创", "减仓？不减，继续拿", "不建议去抄底", "我和他都不买", "兑现业绩指引"];
for (const t of cases) { const r = detectTradingSignals(t, { reference: new Date("2026-11-19T02:00:00Z") }); console.log(t + " => " + (r ? r.action + "/" + r.confidence + " [" + r.matched.join(",") + "]" : "null")); }
