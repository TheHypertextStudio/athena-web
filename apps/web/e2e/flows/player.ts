/**
 * Plays a flow in a real browser, with real clicks and keys from outside the app.
 */
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import type { NorthlineIds } from '../tools/northline/seed';
import type { Flow, FlowStep } from './flow';
import { screenPath } from './screens';

/** The capture morning: 9:41 on Tuesday, January 6, 2026, in Los Angeles. */
const CLOCK = new Date('2026-01-06T09:41:00-08:00');

/** A first visit compiles the page on a development server. */
const SETTLE_TIMEOUT_MS = 60_000;

/** Fix the page's clock and ask Docket to say when it has settled, before anything loads. */
export async function preparePage(page: Page): Promise<void> {
  await page.clock.setFixedTime(CLOCK);
  await page.addInitScript(() => {
    Object.assign(globalThis, { __HYPERTEXT_COLLATERAL__: { moment: 'flow' } });
  });
}

/** Wait until no request is running and the page has stayed that way. */
export async function settle(page: Page): Promise<void> {
  await page.locator('html[data-collateral-settled]').waitFor({
    state: 'attached',
    timeout: SETTLE_TIMEOUT_MS,
  });
}

async function check(
  page: Page,
  { control, text, gone }: Extract<FlowStep, { expect: unknown }>['expect'],
): Promise<void> {
  const named = page.getByTestId(control);
  if (gone) {
    await expect(text === undefined ? named : named.filter({ hasText: text })).toHaveCount(0);
  } else if (text === undefined) {
    await expect(named).toBeVisible();
  } else {
    await expect(named).toHaveText(text);
  }
}

async function playStep(page: Page, step: FlowStep): Promise<void> {
  if (step === 'back') await page.goBack();
  else if ('tap' in step) await page.getByTestId(step.tap).click();
  else if ('type' in step) await page.getByTestId(step.type.control).fill(step.type.text);
  else if ('scroll-to' in step) {
    await page.getByTestId(step['scroll-to']).scrollIntoViewIfNeeded();
  } else if ('expect' in step) await check(page, step.expect);
}

/**
 * Open the flow's screen and take each of its steps as fast as Docket settles.
 *
 * @param page - A page signed in to the Northline account, already through {@link preparePage}.
 * @param flow - The flow to play.
 * @param ids - The Northline records the flow's screen is opened with.
 */
export async function playFlow(page: Page, flow: Flow, ids: NorthlineIds): Promise<void> {
  await page.goto(screenPath(flow.open, ids), { waitUntil: 'domcontentloaded' });
  await settle(page);
  for (const step of flow.steps) {
    await playStep(page, step);
    await settle(page);
  }
}
