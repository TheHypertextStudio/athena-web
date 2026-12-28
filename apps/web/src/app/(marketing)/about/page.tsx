import { redirectToMarketingSite } from '@/lib/marketing-redirect';

/** Read the marketing site address on each request, because it is set per deployment. */
export const dynamic = 'force-dynamic';

/** Redirect app-origin `/about` requests to the canonical marketing site about page. */
export default function AboutRedirectPage(): never {
  redirectToMarketingSite('/about/');
}
