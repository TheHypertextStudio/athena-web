import { redirectToMarketingSite } from '@/lib/marketing-redirect';

/** Read the marketing site address on each request, because it is set per deployment. */
export const dynamic = 'force-dynamic';

/** Redirect app-origin `/privacy` requests to the canonical marketing site privacy policy. */
export default function PrivacyRedirectPage(): never {
  redirectToMarketingSite('/privacy/');
}
