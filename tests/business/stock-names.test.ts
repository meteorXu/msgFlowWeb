import assert from "node:assert/strict";
import test from "node:test";
import {
  allStockNames,
  findAmbiguousStockMentions,
  findStockInSegment,
  findStockInText,
  findStockMentionsInText,
  findStocksInText,
  hasStockReference,
  stockCandidatesByPrefix,
} from "@/lib/stock-names";

function codes(text: string, context?: string): string[] {
  return findStocksInText(text, context).map((hit) => hit.code);
}

test("explicit aliases resolve to the intended stock without substring guesses", () => {
  const cases: Array<[string, string]> = [
    ["东海洋", "002086"],
    ["贝岭-4%附近清了", "600171"],
    ["华虹我今天有买回来", "688347"],
    ["均线附近低吸了猎奇智能", "301661"],
    ["猎奇", "301661"],
  ];
  for (const [text, expected] of cases) {
    assert.deepEqual(codes(text), [expected], text);
  }

  // These are the substring mismatches from the 2026-12-24 leaderboard audit.
  assert.deepEqual(codes("早上就加了东海洋，只看周期龙"), ["002086"]);
  assert.deepEqual(codes("东海洋早盘不符合预期，-4全走了"), ["002086"]);
  assert.deepEqual(codes("猎奇智能"), ["301661"]);
});

test("generic words and full names do not fall through to another stock", () => {
  assert.deepEqual(codes("底线思维"), []);
  assert.deepEqual(codes("今天有"), []);
  assert.deepEqual(codes("588170 尾盘小加0.5成，慧博云通...好底线思维"), ["301316"]);
  assert.deepEqual(codes("华虹我今天有买回来"), ["688347"]);
  assert.deepEqual(codes("东海洋"), ["002086"]);
  assert.deepEqual(codes("猎奇智能"), ["301661"]);
});

test("ambiguous abbreviations resolve only with one exact candidate in context", () => {
  assert.deepEqual(codes("国光"), []);
  assert.deepEqual(codes("国光", "国光电器今天走强"), ["002045"]);
  assert.deepEqual(codes("国光", "002045 今天走强"), ["002045"]);
  assert.deepEqual(codes("国光", "国光电器 国光股份"), []);
  assert.deepEqual(codes("国光", "国光股份"), ["002749"]);

  assert.deepEqual(codes("海洋"), []);
  assert.deepEqual(codes("海洋", "东方海洋 海洋王"), []);
  assert.deepEqual(codes("海洋", "东方海洋"), ["002086"]);
  assert.deepEqual(codes("海洋", "海洋王"), ["002724"]);

  assert.deepEqual(codes("双环"), []);
  assert.deepEqual(codes("双环", "双环传动"), ["002472"]);
  assert.deepEqual(codes("吉大"), []);
  assert.deepEqual(codes("吉大", "吉大正元"), ["003029"]);
  assert.deepEqual(codes("常山"), []);
  assert.deepEqual(codes("常山", "常山北明"), ["000158"]);
});

test("multiple stocks in one sentence keep source order in both APIs", () => {
  const cases: Array<[string, string[]]> = [
    ["光洋撤了加慧博", ["002708", "301316"]],
    ["天创也撤了加荣联", ["603608", "002642"]],
    ["盛合晶微进20%乐鑫不留", ["688820", "688018"]],
  ];
  for (const [text, expected] of cases) {
    assert.deepEqual(codes(text), expected, text);
    assert.deepEqual(
      findStockMentionsInText(text).map((hit) => hit.code),
      expected,
      text,
    );
    assert.deepEqual(
      findStocksInText(text).map((hit) => hit.code),
      expected,
      text,
    );
  }
});

test("existing pinyin-initial and exact-span behavior is preserved", () => {
  assert.deepEqual(codes("中际xc"), ["300308"]);
  assert.deepEqual(codes("三维tx"), ["002115"]);
  assert.deepEqual(codes("新华 cm"), ["600825"]);
  assert.deepEqual(codes("利欧3.65左右卖出"), ["002131"]);
  assert.deepEqual(codes("利欧 3.65左右卖出"), ["002131"]);

  const mention = findStockMentionsInText("新华 cm").find((hit) => hit.code === "600825");
  assert.ok(mention);
  assert.equal("新华 cm".slice(mention!.start, mention!.end), "新华 cm");
});

test("all exported helpers agree on the same extraction result", () => {
  const text = "光洋撤了加慧博";
  assert.equal(findStockInSegment(text)?.code, "002708");
  assert.equal(findStockInText(text)?.code, "002708");
  assert.equal(hasStockReference(text), true);
  assert.equal(hasStockReference("没有提到股票"), false);
  assert.equal(hasStockReference("国光"), false);
  assert.equal(hasStockReference("国光", "国光电器"), true);
  assert.deepEqual(codes("国光", "国光电器 国光股份"), []);
  assert.deepEqual(codes("国光", "002045"), ["002045"]);
});

test("candidate lookup returns the complete ambiguity set for callers", () => {
  assert.deepEqual(
    stockCandidatesByPrefix("国光").map((hit) => hit.code).sort(),
    ["002045", "002749", "605188", "688776"].sort(),
  );
  assert.deepEqual(
    stockCandidatesByPrefix("海洋").map((hit) => hit.code).sort(),
    ["002086", "002724", "301068"].sort(),
  );
  assert.deepEqual(
    stockCandidatesByPrefix("双环").map((hit) => hit.code).sort(),
    ["000707", "002472"].sort(),
  );
});

test("bare ambiguous abbreviations expose their complete candidate set", () => {
  const changshan = findAmbiguousStockMentions("常山");
  assert.equal(changshan.length, 1);
  assert.equal(changshan[0]!.hintText, "常山");
  assert.deepEqual(
    changshan[0]!.candidates.map((candidate) => candidate.code).sort(),
    ["000158", "300255"],
  );

  const taiji = findAmbiguousStockMentions("太极");
  assert.equal(taiji.length, 1);
  assert.deepEqual(
    taiji[0]!.candidates.map((candidate) => candidate.code).sort(),
    ["002368", "600129", "600667"],
  );

  // A unique abbreviation must never be reported as ambiguous.
  assert.deepEqual(findAmbiguousStockMentions("绿盟"), []);
  assert.deepEqual(codes("绿盟"), ["300369"]);

  // Context and resolved full-name spans disambiguate without a duplicate.
  assert.deepEqual(findAmbiguousStockMentions("常山", "常山北明"), []);
  assert.deepEqual(findAmbiguousStockMentions("常山", "300255"), []);
  assert.deepEqual(findAmbiguousStockMentions("常山北明今天减半"), []);
});

test("the extra stock is indexed without changing the public word-cloud list", () => {
  assert.deepEqual(codes("猎奇智能"), ["301661"]);
  assert.equal(allStockNames().includes("猎奇智能"), false);
});

test("stock-names does not own sector/portfolio masking; that stays in signal text prep", () => {
  // The audit's 机器人组合 / 切了些机器人 cases are intentionally left for
  // prepareSignalText(trading-signal.ts) to mask, so this layer's contract
  // remains a dictionary lookup rather than a trading semantics parser.
  assert.deepEqual(codes("机器人组合，不是看好具体某一个标的"), ["300024"]);
  assert.deepEqual(codes("切了些机器人"), ["300024"]);
});
