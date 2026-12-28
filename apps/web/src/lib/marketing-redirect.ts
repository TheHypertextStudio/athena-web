import { redirect } from 'next/navigation';

/**
 * Redirect a legacy marketing or legal route on the app origin to the canonical marketing site.
 *
 * @remarks
 * Always appends a trailing slash to the destination path so browsers that cached an earlier
 * non-trailing-slash `308` from the marketing site to the app origin cannot enter a loop.
 *
 * @param path - Canonical trailing-slash path on the marketing site (for example `/privacy/`).
 */
export function redirectToMarketingSite(path: `/${string}/`): never {
  const marketingSite = process.env['MARKETING_SITE_URL']?.trim().replace(/\/+$/, '');
  redirect(marketingSite ? `${marketingSite}${path}` : '/');
}
