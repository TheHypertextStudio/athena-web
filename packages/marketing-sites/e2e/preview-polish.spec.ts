import { test, expect } from '@playwright/test';

test('Athena uses full tablet navigation and an opaque phone disclosure', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 900 });
  await page.goto('http://127.0.0.1:4173/');
  const nav = page.getByRole('navigation', { name: 'Main navigation', exact: true });
  await expect(nav).toBeVisible();
  const desktopAction = await page.locator('header .header-actions > a').boundingBox();
  expect(desktopAction && desktopAction.x + desktopAction.width).toBeGreaterThan(700 - 48);
  await page.setViewportSize({ width: 390, height: 844 });
  const toggle = page.getByRole('button', { name: 'Navigation', exact: true });
  const phoneAction = await page.locator('header .header-actions > a').boundingBox();
  expect(phoneAction && phoneAction.x + phoneAction.width).toBeGreaterThan(390 - 32);
  await toggle.click();
  await expect(nav).toBeVisible();
  await expect(nav).toHaveCSS('background-color', 'rgb(245, 247, 239)');
  const bounds = await nav.boundingBox();
  const header = await page.locator('header').boundingBox();
  expect(bounds && header && bounds.y >= header.y + header.height - 1).toBe(true);
  await page.screenshot({ path: '../../.scratch/hosted-sites/athena-mobile-menu.png' });
});

test('Athena waits until nearly half the viewport shows the footer before contracting', async ({
  page,
}) => {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('http://127.0.0.1:4173/');
    const stage = page.locator('.closing-stage');
    const footer = page.locator('.closing-athena');
    const top = await footer.evaluate((e) => e.getBoundingClientRect().top + scrollY);
    // No smooth scrolling: exercise the actual scroll-driven material at fixed visibility.
    await page.evaluate(
      (y) => {
        document.documentElement.style.scrollBehavior = 'auto';
        scrollTo(0, y);
      },
      top - 900 * 0.6,
    );
    await expect
      .poll(() => stage.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--reveal'))))
      .toBe(0);
    await page.evaluate((y) => scrollTo(0, y), top - 900 * 0.3);
    await expect
      .poll(() => stage.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--reveal'))))
      .toBeGreaterThan(0.3);
    await page.evaluate((y) => scrollTo(0, y), top);
    await expect
      .poll(() => stage.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--reveal'))))
      .toBe(1);
  }
});

test('Docket introduces its plan without making the phone hero a feature inventory', async ({
  page,
}) => {
  for (const width of [390, 572, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('http://127.0.0.1:4174/');
    const hero = page.locator('.outcome-hero');
    const bounds = await hero.boundingBox();
    expect(bounds?.height).toBeLessThan(850);
    await expect(hero.getByRole('link', { name: 'Start with Docket' })).toBeInViewport();
    await expect(hero.locator('.outcome-scene')).toBeVisible();
    await page.screenshot({ path: `../../.scratch/hosted-sites/docket-hero-${width}.png` });
  }
});

test('Docket draws the mark when the mark is visible, and replays after leaving the footer', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('http://127.0.0.1:4174/');
  const mark = page.locator('.constructed-word');
  const path = page.locator('.word-contours path').first();
  await mark.scrollIntoViewIfNeeded();
  await expect.poll(() => path.evaluate((e) => e.getAnimations().length)).toBeGreaterThan(0);
  await expect(path).toHaveCSS('fill-opacity', '1');
  await page.evaluate(() => {
    document.documentElement.style.scrollBehavior = 'auto';
    scrollTo(0, 0);
  });
  await expect(page.locator('.page-footer')).toHaveClass(/motion-pending/);
  await mark.scrollIntoViewIfNeeded();
  await expect
    .poll(() => path.evaluate((e) => e.getAnimations().some((a) => a.playState === 'running')))
    .toBe(true);
});
