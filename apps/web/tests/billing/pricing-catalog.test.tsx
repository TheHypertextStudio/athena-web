import '@testing-library/jest-dom/vitest';

import {
  DISCOUNT_PROGRAMS,
  formatUsdCents,
  PLAN_CATALOG,
  PLAN_TIERS,
} from '@docket/billing/catalog';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import PricingPage from '@/app/(marketing)/pricing/page';
import { PricingProducts } from '@/components/marketing/pricing-products';

afterEach(cleanup);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

describe('web pricing surfaces consume @docket/billing/catalog', () => {
  it('renders Free, Docket Pro, and Docket for Teams cards directly from catalog', () => {
    render(<PricingProducts />);

    for (const tier of PLAN_TIERS) {
      expect(screen.getByRole('heading', { name: tier.name })).toBeInTheDocument();
      expect(screen.getByText(tier.price)).toBeInTheDocument();
    }
    expect(screen.getAllByText(/Athena included once ready/i)).toHaveLength(2);
  });

  it('renders canonical pricing FAQ values without duplicated numbers', () => {
    render(<PricingPage />);

    const teamsPrice = escapeRegex(formatUsdCents(PLAN_CATALOG.docket_teams.monthlyPriceCents));
    const studentPrice = escapeRegex(DISCOUNT_PROGRAMS.student.formattedDiscountedPrice);
    const nonprofitPrice = escapeRegex(DISCOUNT_PROGRAMS.nonprofit.formattedDiscountedPrice);

    expect(screen.getAllByText(new RegExp(teamsPrice)).length).toBeGreaterThanOrEqual(2);
    expect(
      screen.getByText(new RegExp(`${String(PLAN_CATALOG.docket_pro.trialDays)}-day free trial`)),
    ).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`${studentPrice}.*${nonprofitPrice}`))).toBeInTheDocument();
  });
});
