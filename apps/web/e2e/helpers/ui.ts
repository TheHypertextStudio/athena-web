/**
 * Small shared UI helpers: the app's inline error-alert assertion and the one screenshot convention.
 *
 * @remarks
 * The app has no toast system — failures render as a non-empty `role="alert"` banner, asserted the
 * same way in several specs ({@link expectAlert}). Screenshots standardize on `testInfo.attach`
 * ({@link attachShot}) so artifacts land in the Playwright report (`playwright show-report`) rather
 * than a bespoke `E2E_SHOT_DIR` on disk.
 */
import type { Locator, Page, TestInfo } from '@playwright/test';

import { TIMEOUTS } from './constants';
import { expect } from './fixtures';

/** An assertion handle for the first non-empty error alert, e.g. `await expectAlert(page).toBeVisible()`. */
export function expectAlert(page: Page) {
  return expect(page.locator('[role="alert"]').filter({ hasText: /\S/ }).first());
}

/** Attach a PNG screenshot of the page (or a specific locator) to the test report under `name`. */
export async function attachShot(
  testInfo: TestInfo,
  target: Page | Locator,
  name: string,
): Promise<void> {
  await testInfo.attach(name, { body: await target.screenshot(), contentType: 'image/png' });
}

/**
 * Switch the page between the light and dark themes for a screenshot.
 *
 * @remarks
 * The design system expresses dark mode with `@media (prefers-color-scheme: dark)` and nothing
 * else — there is no `.dark` class and no `data-theme` attribute. Toggling a class therefore
 * changes nothing while looking like it worked, which is how several specs came to attach
 * light-mode screenshots under a `-dark` filename. Emulating the media query is the only thing
 * that actually flips it.
 *
 * @param page - The page to re-render.
 * @param scheme - Which theme to render in.
 */
export async function setColorScheme(page: Page, scheme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme });
}

/**
 * Select a page tab and wait until it is the selected one.
 *
 * A tab is visible in the server-rendered page before React attaches its click handler, so a click
 * right after navigation can do nothing. Clicking a tab that is already selected changes nothing,
 * which makes the retry safe.
 */
export async function selectTab(page: Page, name: string): Promise<void> {
  const tab = page.getByRole('tab', { name, exact: true });
  await expect(async () => {
    await tab.click({ timeout: 1000 });
    await expect(tab).toHaveAttribute('aria-selected', 'true', { timeout: 1000 });
  }).toPass({ timeout: TIMEOUTS.pageReady });
}

/** How {@link chooseEntity} names the option to pick. */
export type EntityChoice = string | { readonly label: string };

/**
 * Open a searchable form field and pick one option, as `selectOption` does for a native select.
 *
 * @param control - The field to open.
 * @param choice - The option's value, or its visible label.
 */
export async function chooseEntity(control: Locator, choice: EntityChoice): Promise<void> {
  await control.click();
  const options = control.page().getByRole('listbox').last();
  const option =
    typeof choice === 'string'
      ? options.locator(`[role="option"][id$="-option-value-${encodeURIComponent(choice)}"]`)
      : options.getByRole('option', { name: choice.label });
  await option.first().getByRole('button').click();
}
