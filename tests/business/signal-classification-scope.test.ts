import assert from "node:assert/strict";
import test from "node:test";

import {
  SIGNAL_CLASSIFICATION_CHANNEL_WHERE,
  SIGNAL_TRADING_CHANNEL_WHERE,
  isSignalClassificationChannel,
  isSignalTradingChannel,
} from "@/lib/signal-classification-scope";

test("signal classification scope excludes news and research channels", () => {
  assert.equal(
    isSignalClassificationChannel({ isActive: true, isListed: true, category: "news" }),
    false,
  );
  assert.equal(
    isSignalClassificationChannel({ isActive: true, isListed: true, category: "research" }),
    false,
  );
});

test("signal classification scope requires an active, listed KOL channel", () => {
  assert.equal(
    isSignalClassificationChannel({ isActive: false, isListed: true, category: null }),
    false,
  );
  assert.equal(
    isSignalClassificationChannel({ isActive: true, isListed: false, category: null }),
    false,
  );
  assert.equal(
    isSignalClassificationChannel({ isActive: true, isListed: true, category: null }),
    true,
  );
});

test("the shared Prisma scope contains every required condition", () => {
  assert.deepEqual(SIGNAL_CLASSIFICATION_CHANNEL_WHERE, {
    isActive: true,
    isListed: true,
    category: null,
  });
});

test("the trading scope adds the operator switch on top of classification", () => {
  assert.deepEqual(SIGNAL_TRADING_CHANNEL_WHERE, {
    isActive: true,
    isListed: true,
    category: null,
    signalsEnabled: true,
  });
});

test("a channel with signals disabled is classified but never trades", () => {
  const disabled = { isActive: true, isListed: true, category: null, signalsEnabled: false };

  // 关掉买卖判断的频道仍要产出盘前计划/研报等标签 —— 分类范围必须包含它。
  assert.equal(isSignalClassificationChannel(disabled), true);
  assert.equal(isSignalTradingChannel(disabled), false);
  assert.equal(
    isSignalTradingChannel({ isActive: true, isListed: true, category: null, signalsEnabled: true }),
    true,
  );
});
