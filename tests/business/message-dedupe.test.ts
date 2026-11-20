import assert from "node:assert/strict";
import test from "node:test";
import { contentFingerprint } from "@/lib/window-messages";

test("内容指纹忽略空白和大小写", () => {
  // 同一条内容相邻两秒发两次（2026-11-19 审计里的真实例子）
  const a = "科创ETF也爆量了，狗队又在抄底买入";
  const b = "科创ETF也爆量了， 狗队又在抄底买入\n";
  assert.equal(contentFingerprint(a), contentFingerprint(b));
});

test("内容不同的指纹不同", () => {
  assert.notEqual(
    contentFingerprint("买入北方华创"),
    contentFingerprint("买入北方华创2"),
  );
});
