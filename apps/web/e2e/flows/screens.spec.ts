/**
 * Opens every screen in light and dark, so a new page is checked before anyone writes a flow for it.
 *
 * @remarks
 * Fails when a page has no name, does not open, throws, never settles, scrolls sideways, or has a
 * control that a screen reader cannot name. Saves a picture of each screen in
 * `test-results/screens/<light|dark>`. `pnpm --filter @docket/web test:screens` runs it. It opens
 * more than eighty pages, so it runs on demand and not on every push.
 */
import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import type { Page } from '@playwright/test';
import type axeCore from 'axe-core';

import { expect } from '../helpers/fixtures';
import type { NorthlineIds } from '../tools/northline/seed';
import { readOnlyTest as test } from './northline';
import { preparePage, settle } from './player';
import { NOT_OPENED, screenPath, SCREENS, SIGNED_OUT_SCREENS } from './screens';

const WEB = join(import.meta.dirname, '../..');
const PICTURES = join(WEB, 'test-results/screens');
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

/**
 * React's complaint that the server drew another time than the browser. The browser is held at the
 * capture morning and the server is not, so every page that shows a time says this.
 */
const CLOCK_MISMATCH = 'Hydration failed because the server rendered';

/** The axe rules that find a control with nothing for a screen reader to say. */
const NAME_RULES = [
  'aria-command-name',
  'aria-input-field-name',
  'aria-toggle-field-name',
  'button-name',
  'input-button-name',
  'label',
  'link-name',
  'select-name',
];

/** The address of every page under `src/app`, without the route groups. */
function pageAddresses(): readonly string[] {
  return globSync('src/app/**/page.tsx', { cwd: WEB }).map(
    (file) =>
      `/${file
        .split('/')
        .slice(2, -1)
        .filter((part) => !part.startsWith('('))
        .join('/')}`,
  );
}

/** The markup of each control that has no accessible name. */
async function unnamedControls(page: Page): Promise<readonly string[]> {
  await page.evaluate(AXE);
  return page.evaluate(async (rules) => {
    const { axe } = globalThis as unknown as { axe: typeof axeCore };
    const { violations } = await axe.run(document, {
      runOnly: { type: 'rule', values: [...rules] },
    });
    return violations.flatMap(({ nodes }) => nodes.map(({ html }) => html.slice(0, 200)));
  }, NAME_RULES);
}

async function photograph(page: Page, name: string): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.screenshot({
      path: join(PICTURES, colorScheme, `${name}.png`),
      animations: 'disabled',
    });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

/** Open one screen, photograph it, and fail on anything a person would trip over. */
async function checkScreen(page: Page, name: string, ids?: NorthlineIds): Promise<void> {
  const thrown: string[] = [];
  const record = (error: Error): void => {
    if (!error.message.startsWith(CLOCK_MISMATCH)) thrown.push(error.message);
  };
  page.on('pageerror', record);
  const path = screenPath(name, ids);
  const response = await page.goto(path, { waitUntil: 'domcontentloaded' });
  expect(response?.status()).toBe(200);
  await settle(page);
  await photograph(page, name);
  page.off('pageerror', record);
  expect(new URL(page.url()).pathname).toBe(path);
  expect(thrown).toEqual([]);
  expect(await unnamedControls(page), 'controls without a name').toEqual([]);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    'pixels the page scrolls sideways',
  ).toBeLessThanOrEqual(0);
}

test('every page has a name or a reason it is not opened', () => {
  const listed = [
    ...Object.values(SCREENS),
    ...Object.values(SIGNED_OUT_SCREENS),
    ...Object.keys(NOT_OPENED),
  ];
  expect([...new Set(listed)].sort()).toEqual([...pageAddresses()].sort());
});

test.describe('signed in', () => {
  for (const name of Object.keys(SCREENS)) {
    test(name, async ({ sharedNorthline: { page, ids } }) => {
      await checkScreen(page, name, ids);
    });
  }
});

test.describe('signed out', () => {
  for (const name of Object.keys(SIGNED_OUT_SCREENS)) {
    test(name, async ({ page }) => {
      await preparePage(page);
      await checkScreen(page, name);
    });
  }
});
