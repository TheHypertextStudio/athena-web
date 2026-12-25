import { redirect } from 'next/navigation';

/** Redirect app-origin `/pricing` requests to the canonical marketing site pricing page. */
export const dynamic = 'force-dynamic';

export default function PricingRedirectPage(): never {
  const marketingSite = process.env['MARKETING_SITE_URL']?.trim().replace(/\/+$/, '');
  redirect(marketingSite ? `${marketingSite}/pricing/` : '/');
}
