import '@testing-library/jest-dom/vitest';

import { PLAN_TIERS } from '@docket/billing/catalog';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import PricingPage from '@/app/(marketing)/pricing/page';
import { PricingProducts } from '@/components/marketing/pricing-products';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('web pricing surfaces consume @docket/billing/catalog', () => {
  it('renders Free, Docket Pro, and Docket for Teams cards directly from catalog', () => {
    render(<PricingProducts />);

    for (const tier of PLAN_TIERS) {
      expect(screen.getByRole('heading', { name: tier.name })).toBeInTheDocument();
      expect(screen.getByText(tier.price)).toBeInTheDocument();
    }
    expect(screen.getAllByText(/Athena included once ready/i)).toHaveLength(2);
  });

  it('sends /pricing to the marketing site, which owns the pricing page', () => {
    vi.stubEnv('MARKETING_SITE_URL', 'https://marketing.example.com/');

    expect(() => PricingPage()).toThrow(
      expect.objectContaining({
        digest: expect.stringContaining(';https://marketing.example.com/pricing/;') as string,
      }),
    );
  });
});
