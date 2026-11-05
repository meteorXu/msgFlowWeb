import assert from "node:assert/strict";
import test from "node:test";
import { extractJsonObject, stripCodeFences } from "@/lib/json-extract";

test("extractJsonObject parses a plain JSON object", () => {
  const parsed = extractJsonObject('{"a":1,"b":"x"}');
  assert.deepEqual(parsed, { a: 1, b: "x" });
});

test("extractJsonObject unwraps markdown code fences", () => {
  const parsed = extractJsonObject('```json\n{"a":1}\n```');
  assert.deepEqual(parsed, { a: 1 });
});

test("extractJsonObject ignores surrounding prose", () => {
  const parsed = extractJsonObject('好的，这是结果：\n{"a":1}\n希望有帮助。');
  assert.deepEqual(parsed, { a: 1 });
});

test("extractJsonObject ignores braces inside string values", () => {
  // 原来"取第一个 { 到最后一个 }"会把这段切坏 ——
  // 2026-11-05 的复盘就是这么丢的（调用成功，解析失败）。
  const parsed = extractJsonObject('{"note":"这里有个 } 还有个 {","a":1}');
  assert.deepEqual(parsed, { note: "这里有个 } 还有个 {", a: 1 });
});

test("extractJsonObject handles escaped quotes", () => {
  const parsed = extractJsonObject('{"note":"他说\\"然后 { 走了\\"","a":2}');
  assert.equal(parsed?.a, 2);
});

test("extractJsonObject repairs a trailing comma", () => {
  const parsed = extractJsonObject('{"a":1,"b":[1,2,],}');
  assert.deepEqual(parsed, { a: 1, b: [1, 2] });
});

test("extractJsonObject returns null when there is no JSON at all", () => {
  assert.equal(extractJsonObject("今天市场情绪不错，没有结构化输出"), null);
  assert.equal(extractJsonObject(""), null);
});

test("extractJsonObject returns null for an array at the top level", () => {
  assert.equal(extractJsonObject("[1,2,3]"), null);
});

test("stripCodeFences leaves plain text alone", () => {
  assert.equal(stripCodeFences("  hello  "), "hello");
});
