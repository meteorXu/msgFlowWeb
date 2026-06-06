export const RESEARCH_VIP_ANNUAL_COST = 8888;

export type MembershipCycle = "monthly" | "annual" | "lifetime";

export function annualCost(monthlyCost: number): number {
  return Math.floor(monthlyCost * 12 * 0.8);
}

export function addOneYear(date: Date): Date {
  const next = new Date(date);
  next.setFullYear(next.getFullYear() + 1);
  return next;
}

export function getSubscriptionMembership(
  subscribedAt: Date,
  expiresAt: Date | null,
): { billingCycle: MembershipCycle; membershipLabel: string } {
  if (!expiresAt) {
    return { billingCycle: "lifetime", membershipLabel: "长期会员" };
  }

  const totalDays = Math.max(
    1,
    Math.round((expiresAt.getTime() - subscribedAt.getTime()) / 86_400_000),
  );

  if (totalDays >= 300) {
    return { billingCycle: "annual", membershipLabel: "年度会员" };
  }

  return { billingCycle: "monthly", membershipLabel: "月度会员" };
}
