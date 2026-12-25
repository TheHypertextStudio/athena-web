import { buildBillingFaq } from '@docket/billing/catalog';
import type { Metadata } from 'next';
import type { JSX } from 'react';

import { ClosingSection } from '@/components/marketing/closing-section';
import { PricingProducts } from '@/components/marketing/pricing-products';
import { SUPPORT_EMAIL } from '@/lib/support-contact';

/** Pricing page metadata. */
export const metadata: Metadata = {
  title: 'Pricing',
  description: 'What Docket, Docket Pro, and Docket for Teams cost.',
};

const FAQS = buildBillingFaq({ supportEmail: SUPPORT_EMAIL });

/** Pricing page — canonical catalog plans plus a rule-separated FAQ in the editorial register. */
export default function PricingPage(): JSX.Element {
  return (
    <>
      <PricingProducts />
      <section className="border-outline-variant border-t">
        <div className="mx-auto w-full max-w-3xl px-6 py-16">
          <h2 className="font-display text-ink text-headline-medium text-balance">
            Billing details
          </h2>
          <dl className="divide-outline-variant mt-8 flex flex-col divide-y">
            {FAQS.map((faq) => (
              <div key={faq.question} className="flex flex-col gap-2 py-6">
                <dt className="font-display text-ink text-title-large">{faq.question}</dt>
                <dd className="text-ink-muted text-body-large">{faq.answer}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
      <ClosingSection />
    </>
  );
}
