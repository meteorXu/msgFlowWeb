import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateSubscriptionRefund,
  normalizeBillingCycle,
} from "@/lib/subscription-service";

test("normalizeBillingCycle defaults unknown values to monthly", () => {
  assert.equal(normalizeBillingCycle("annual"), "annual");
  assert.equal(normalizeBillingCycle("monthly"), "monthly");
  assert.equal(normalizeBillingCycle("quarterly"), "monthly");
  assert.equal(normalizeBillingCycle(undefined), "monthly");
});

test("calculateSubscriptionRefund prorates monthly subscriptions by remaining days", () => {
  const refund = calculateSubscriptionRefund({
    subscribedAt: new Date("2026-06-01T00:00:00.000Z"),
    expiresAt: new Date("2026-07-01T00:00:00.000Z"),
    now: new Date("2026-06-16T00:00:00.000Z"),
    monthlyCost: 300,
  });

  assert.deepEqual(refund, {
    refundAmount: 150,
    remainingDays: 15,
  });
});

test("calculateSubscriptionRefund uses annual discount for long cycles", () => {
  const refund = calculateSubscriptionRefund({
    subscribedAt: new Date("2026-01-01T00:00:00.000Z"),
    expiresAt: new Date("2027-01-01T00:00:00.000Z"),
    now: new Date("2026-07-02T00:00:00.000Z"),
    monthlyCost: 100,
  });

  assert.deepEqual(refund, {
    refundAmount: 481,
    remainingDays: 183,
  });
});

test("calculateSubscriptionRefund returns zero for expired subscriptions", () => {
  const refund = calculateSubscriptionRefund({
    subscribedAt: new Date("2026-01-01T00:00:00.000Z"),
    expiresAt: new Date("2026-02-01T00:00:00.000Z"),
    now: new Date("2026-06-20T00:00:00.000Z"),
    monthlyCost: 100,
  });

  assert.deepEqual(refund, {
    refundAmount: 0,
    remainingDays: 0,
  });
});
