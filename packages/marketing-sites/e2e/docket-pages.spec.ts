import { test, expect } from '@playwright/test';
import { injectAxe, getViolations } from 'axe-playwright';

const DOCKET_ORIGIN = 'http://127.0.0.1:4174';
const SUBPAGES = [
  { path: '/developers/', heading: 'Build against the work graph.' },
  { path: '/pricing/', heading: 'One flat organization price. Never per seat.' },
  { path: '/android/', heading: 'Your workday in your pocket.' },
  { path: '/security/', heading: 'Narrow authority. Explicit approvals.' },
] as const;

for (const subpage of SUBPAGES) {
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const width of [1440, 390, 320]) {
      test(`Docket ${subpage.path} (${colorScheme}, ${width}px): layout, grid, and accessibility`, async ({
        page,
      }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        page.on('response', (response) => {
          if (response.url().startsWith(DOCKET_ORIGIN) && response.status() >= 400) {
            errors.push(`${response.status()} ${response.url()}`);
          }
        });
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await page.goto(`${DOCKET_ORIGIN}${subpage.path}`);
        await page.evaluate(() => document.fonts.ready);
        await expect(page.getByRole('heading', { level: 1 })).toContainText(subpage.heading);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        expect(await page.locator('body').innerText()).not.toMatch(/[↗↳↑↓→←↶↖↘↙]/u);
        await injectAxe(page);
        const violations = await getViolations(page, undefined, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
        });
        expect(
          violations.map((violation) => ({
            id: violation.id,
            targets: violation.nodes.map((node) => node.target),
          })),
        ).toEqual([]);
        expect(errors).toEqual([]);
      });
    }
  }
}

test('Docket homepage routes to standalone pages and keeps hero schematic visible', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(DOCKET_ORIGIN);
  await expect(page.locator('.hero-schematic')).toBeVisible();
  await expect(page.locator('#systems')).toContainText('https://api.clearthedocket.com/mcp');
  await expect(page.locator('#surfaces')).toContainText('Native Android client');
  await expect(page.locator('#pricing')).not.toContainText('Linear');
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Pricing' })
    .click();
  await expect(page).toHaveURL(`${DOCKET_ORIGIN}/pricing/`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'One flat organization price. Never per seat.',
  );
  await expect(page.locator('main')).toContainText('Docket Pro');
  await expect(page.locator('main')).toContainText('50% off Docket Pro');
  await expect(page.locator('main')).not.toContainText(/\bEnterprise\b/);
  await expect(page.locator('#team-math')).not.toContainText('Linear');
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Developers' })
    .click();
  await expect(page).toHaveURL(`${DOCKET_ORIGIN}/developers/`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'Build against the work graph.',
  );
});
