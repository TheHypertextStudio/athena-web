import { redirect } from 'next/navigation';

/** Read the marketing site address on each request, because it is set per deployment. */
export const dynamic = 'force-dynamic';

/** Redirect app-origin `/pricing` requests to the canonical marketing site pricing page. */
export default function PricingRedirectPage(): never {
  const marketingSite = process.env['MARKETING_SITE_URL']?.trim().replace(/\/+$/, '');
  redirect(marketingSite ? `${marketingSite}/pricing/` : '/');
}
