import { redirectToMarketingSite } from '@/lib/marketing-redirect';

/** Read the marketing site address on each request, because it is set per deployment. */
export const dynamic = 'force-dynamic';

/** Redirect app-origin `/terms` requests to the canonical marketing site terms of service. */
export default function TermsRedirectPage(): never {
  redirectToMarketingSite('/terms/');
}
