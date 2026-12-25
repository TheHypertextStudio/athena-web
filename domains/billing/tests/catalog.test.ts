import { describe, expect, it } from 'vitest';

import {
  BILLING_CURRENCY,
  BILLING_FAQ,
  BILLING_INTERVAL,
  buildBillingFaq,
  buildTeamsMailto,
  calculateDiscountedCents,
  DEFAULT_TRIAL_DAYS,
  DISCOUNT_PROGRAMS,
  DOCKET_PRO_MONTHLY_LOOKUP_KEY,
  DOCKET_PRO_MONTHLY_PRICE_CENTS,
  DOCKET_TEAMS_BASE_MONTHLY_PRICE_CENTS,
  DOCKET_TEAMS_INCLUDED_MEMBERS,
  DOCKET_TEAMS_MONTHLY_LOOKUP_KEY,
  FEATURE_COMPARISON,
  formatUsdCents,
  getDiscountProgram,
  getDiscountProgramForWorkspace,
  getPaidPlan,
  getPlan,
  getPlanByMarketingTier,
  getPlanForWorkspace,
  isPaidPlanKey,
  isPlanKey,
  NONPROFIT_DISCOUNT_PERCENT_OFF,
  PAID_PLAN_CATALOG,
  PAID_PLAN_KEYS,
  PLAN_CATALOG,
  PLAN_KEYS,
  PLAN_TIERS,
  STUDENT_DISCOUNT_PERCENT_OFF,
} from '../src/catalog';

describe('canonical billing catalog', () => {
  it('defines Free, Docket Pro, and Docket for Teams with exact published prices and rules', () => {
    expect(PLAN_KEYS).toEqual(['docket_free', 'docket_pro', 'docket_teams']);
    expect(PAID_PLAN_KEYS).toEqual(['docket_pro', 'docket_teams']);
    expect(BILLING_CURRENCY).toBe('usd');
    expect(BILLING_INTERVAL).toBe('month');
    expect(DEFAULT_TRIAL_DAYS).toBe(14);

    expect(PLAN_CATALOG.docket_free).toMatchObject({
      key: 'docket_free',
      tierId: 'free',
      name: 'Docket',
      paid: false,
      monthlyPriceCents: 0,
      priceDisplay: 'Free',
      trialDays: 0,
      maxPersonalWorkspaces: 1,
      unlimitedSharedWorkspaces: false,
      athena: { included: false, status: 'not_included' },
    });

    expect(PLAN_CATALOG.docket_pro).toMatchObject({
      key: 'docket_pro',
      tierId: 'pro',
      name: 'Docket Pro',
      paid: true,
      stripeLookupKey: DOCKET_PRO_MONTHLY_LOOKUP_KEY,
      monthlyPriceCents: DOCKET_PRO_MONTHLY_PRICE_CENTS,
      priceDisplay: '$8',
      trialDays: 14,
      maxPersonalWorkspaces: 1,
      unlimitedSharedWorkspaces: false,
      discountProgramKey: 'student',
      athena: { included: true, status: 'included_waitlist_gated' },
    });

    expect(PLAN_CATALOG.docket_teams).toMatchObject({
      key: 'docket_teams',
      tierId: 'teams',
      name: 'Docket for Teams',
      paid: true,
      stripeLookupKey: DOCKET_TEAMS_MONTHLY_LOOKUP_KEY,
      monthlyPriceCents: DOCKET_TEAMS_BASE_MONTHLY_PRICE_CENTS,
      priceDisplay: 'From $29',
      includedMembers: DOCKET_TEAMS_INCLUDED_MEMBERS,
      pricingModel: 'org_size_bands',
      unlimitedSharedWorkspaces: true,
      discountProgramKey: 'nonprofit',
      athena: { included: true, status: 'included_waitlist_gated' },
    });

    expect(PAID_PLAN_CATALOG.docket_pro.monthlyPriceCents).toBe(800);
    expect(PAID_PLAN_CATALOG.docket_teams.monthlyPriceCents).toBe(2900);
  });

  it('derives student 50% Pro ($4/mo) and nonprofit 50% Teams ($14.50/mo) discounts', () => {
    expect(STUDENT_DISCOUNT_PERCENT_OFF).toBe(50);
    expect(NONPROFIT_DISCOUNT_PERCENT_OFF).toBe(50);

    expect(DISCOUNT_PROGRAMS.student).toMatchObject({
      applicablePlanKey: 'docket_pro',
      workspaceScope: 'personal',
      percentOff: 50,
      discountedMonthlyPriceCents: 400,
      formattedDiscountedPrice: '$4',
    });

    expect(DISCOUNT_PROGRAMS.nonprofit).toMatchObject({
      applicablePlanKey: 'docket_teams',
      workspaceScope: 'shared',
      percentOff: 50,
      discountedMonthlyPriceCents: 1450,
      formattedDiscountedPrice: '$14.50',
    });

    expect(getDiscountProgram('student')).toBe(DISCOUNT_PROGRAMS.student);
    expect(getDiscountProgram('nonprofit')).toBe(DISCOUNT_PROGRAMS.nonprofit);
    expect(getDiscountProgramForWorkspace(true)).toBe(DISCOUNT_PROGRAMS.student);
    expect(getDiscountProgramForWorkspace(false)).toBe(DISCOUNT_PROGRAMS.nonprofit);
  });

  it('formats USD cents cleanly and calculates discounted minor units', () => {
    expect(formatUsdCents(0)).toBe('$0');
    expect(formatUsdCents(400)).toBe('$4');
    expect(formatUsdCents(800)).toBe('$8');
    expect(formatUsdCents(1450)).toBe('$14.50');
    expect(formatUsdCents(2900)).toBe('$29');

    expect(calculateDiscountedCents(800, 50)).toBe(400);
    expect(calculateDiscountedCents(2900, 50)).toBe(1450);
  });

  it('resolves plans by key, marketing tier, and workspace scope', () => {
    expect(isPlanKey('docket_free')).toBe(true);
    expect(isPlanKey('docket_pro')).toBe(true);
    expect(isPlanKey('docket_teams')).toBe(true);
    expect(isPlanKey('docket_enterprise')).toBe(false);

    expect(isPaidPlanKey('docket_free')).toBe(false);
    expect(isPaidPlanKey('docket_pro')).toBe(true);
    expect(isPaidPlanKey('docket_teams')).toBe(true);

    expect(getPlan('docket_free').tierId).toBe('free');
    expect(getPaidPlan('docket_teams').monthlyPriceCents).toBe(2900);
    expect(getPlanByMarketingTier('pro')).toBe(PLAN_CATALOG.docket_pro);
    expect(getPlanByMarketingTier('teams')).toBe(PLAN_CATALOG.docket_teams);
    expect(getPlanForWorkspace(true)).toBe(PLAN_CATALOG.docket_pro);
    expect(getPlanForWorkspace(false)).toBe(PLAN_CATALOG.docket_teams);
  });

  it('exports aligned marketing tiers, feature comparison rows, and FAQ helpers', () => {
    expect(PLAN_TIERS.map((tier) => [tier.id, tier.planKey, tier.price])).toEqual([
      ['free', 'docket_free', 'Free'],
      ['pro', 'docket_pro', '$8'],
      ['teams', 'docket_teams', 'From $29'],
    ]);

    const athenaRow = FEATURE_COMPARISON.find((row) => row.capability === 'Athena');
    expect(athenaRow).toMatchObject({
      free: '—',
      pro: 'Included at launch (invite-only early access)',
      teams: 'Included at launch (invite-only early access)',
    });

    expect(buildTeamsMailto('team@example.com')).toBe(
      'mailto:team@example.com?subject=Docket%20for%20Teams',
    );
    expect(BILLING_FAQ.length).toBeGreaterThanOrEqual(4);
    const customFaq = buildBillingFaq({ supportEmail: 'help@example.test' });
    expect(customFaq[0]?.answer).toContain('$29');
    expect(customFaq[0]?.answer).toContain('10 people');
    expect(customFaq[0]?.answer).toContain('help@example.test');
    expect(customFaq[1]?.answer).toContain('14-day');
    expect(customFaq[1]?.answer).toContain('early access');
    expect(customFaq[3]?.answer).toContain('$4');
    expect(customFaq[3]?.answer).toContain('$14.50');
  });
});
