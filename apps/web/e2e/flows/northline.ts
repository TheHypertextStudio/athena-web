/**
 * The base test for flows and screens: a page signed in as Jordan, with the Northline workspace.
 */
import type { BrowserContext, Page } from '@playwright/test';

import { signUpAndOnboard } from '../helpers/app';
import { ORIGIN } from '../helpers/constants';
import { test as base } from '../helpers/fixtures';
import { addVirtualAuthenticator } from '../helpers/webauthn';
import { type NorthlineIds, seedNorthline } from '../tools/northline/seed';
import { preparePage } from './player';

/** A signed-in page, and the records of the workspace it is signed in to. */
export interface Northline {
  readonly page: Page;
  readonly ids: NorthlineIds;
}

/** Sign a new account up in `page` and give it the Northline workspace. */
export async function openNorthline(page: Page, context: BrowserContext): Promise<Northline> {
  const apiOrigin = process.env['API_URL'];
  if (!apiOrigin) throw new Error('Set API_URL to the dev stack API origin.');
  await signUpAndOnboard(page, 'northline');
  const cookies = await context.cookies();
  const ids = await seedNorthline({
    webOrigin: ORIGIN,
    apiOrigin,
    cookie: cookies.map(({ name, value }) => `${name}=${value}`).join('; '),
  });
  const signedIn = await context.newPage();
  await preparePage(signedIn);
  return { page: signedIn, ids };
}

/** A `northline` for each test, because a flow changes the workspace it runs in. */
export const test = base.extend<{ northline: Northline }>({
  northline: async ({ page, context }, provide) => {
    await provide(await openNorthline(page, context));
  },
});

/** One Northline for every test of a worker, for tests that only look at it. */
export const readOnlyTest = base.extend<object, { readonly sharedNorthline: Northline }>({
  sharedNorthline: [
    async ({ browser }, provide) => {
      const context = await browser.newContext({ baseURL: ORIGIN, serviceWorkers: 'block' });
      const page = await context.newPage();
      await addVirtualAuthenticator(page);
      await provide(await openNorthline(page, context));
      await context.close();
    },
    { scope: 'worker', timeout: 5 * 60_000 },
  ],
});
