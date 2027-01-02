import { expect, test } from '@playwright/test';
import { getViolations, injectAxe } from 'axe-playwright';

const DOCKET_ORIGIN = 'http://127.0.0.1:4174';
const SUBPAGES = [
  { path: '/features/', heading: 'One connected system from strategy to Tuesday afternoon.' },
  {
    path: '/solutions/',
    heading: 'Structured for complex work across every scale and discipline.',
  },
  {
    path: '/for/individuals/',
    heading: 'Run multi-project plans without maintaining a DIY database.',
  },
  {
    path: '/for/teams/',
    heading: 'Put the whole company in one workspace without paying seat rent.',
  },
  {
    path: '/for/engineering/',
    heading: 'Issue trackers stop at tickets. Docket runs the release.',
  },
  {
    path: '/for/marketing/',
    heading: 'Your campaigns belong on the same timeline as the product.',
  },
  { path: '/pricing/', heading: 'Plans for individuals and teams.' },
  { path: '/download/', heading: 'Download Docket.' },
  { path: '/developers/', heading: 'Build against the work graph.' },
  { path: '/changelog/', heading: 'Changelog.' },
  {
    path: '/about/',
    heading: 'Why we are building one shared record for plans, days, and time.',
  },
  { path: '/privacy/', heading: 'Privacy policy' },
  { path: '/terms/', heading: 'Terms of service' },
  { path: '/legal/history/', heading: 'Policy history' },
  { path: '/legal/history/terms-2026-08-28/', heading: 'Terms of service' },
  { path: '/legal/history/privacy-2026-09-08/', heading: 'Privacy policy' },
  { path: '/legal/history/privacy-2026-10-14/', heading: 'Privacy policy' },
  { path: '/legal/history/privacy-2027-01-01/', heading: 'Privacy policy' },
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
        expect(await page.locator('body').innerText()).not.toMatch(/[↗↳↑↓→←↶↖↘↙·]/u);
        await expect(page.locator('.spec-tag, .subpage-summary, .platform-badge')).toHaveCount(0);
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

test('Docket homepage routes across the five-link Astro navigation cleanly', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(DOCKET_ORIGIN);
  await expect(page.locator('.hero-schematic, .spec-tag, .subpage-summary')).toHaveCount(0);
  await expect(page.locator('.outcome-hero a')).toHaveCount(2);
  expect(await page.locator('main').innerText()).not.toMatch(/\bMCP\b/);
  expect(await page.locator('body').innerText()).not.toMatch(/·/u);
  await expect(page.locator('#systems')).toHaveCount(0);
  await expect(page.locator('#why')).toBeVisible();
  await expect(page.locator('#surfaces')).toContainText('Docket for Android');
  await expect(page.locator('#pricing')).not.toContainText('Linear');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('link', { name: 'Features' }).click();
  await expect(page).toHaveURL(`${DOCKET_ORIGIN}/features/`);
  await nav.getByRole('link', { name: 'Solutions' }).click();
  await expect(page).toHaveURL(`${DOCKET_ORIGIN}/solutions/`);
  await page.getByRole('link', { name: 'Docket for individuals' }).click();
  await expect(page).toHaveURL(`${DOCKET_ORIGIN}/for/individuals/`);
  await nav.getByRole('link', { name: 'Download' }).click();
  await expect(page).toHaveURL(`${DOCKET_ORIGIN}/download/`);
  await expect(page.locator('#android')).toContainText('Android (Open Beta)');
  await nav.getByRole('link', { name: 'Pricing' }).click();
  await expect(page).toHaveURL(`${DOCKET_ORIGIN}/pricing/`);
  await expect(page.locator('main > section')).toHaveCount(4);
  await expect(page.locator('main')).toContainText('Docket Pro');
  await expect(page.locator('main')).toContainText('Docket for Teams');
  await expect(page.locator('#plans')).toContainText('From $29');
  await expect(page.locator('.offer-price').filter({ hasText: 'Custom' })).toHaveCount(0);
  await expect(page.locator('main')).toContainText('50% off Docket Pro');
  await expect(page.locator('#features')).toBeVisible();
  await expect(page.locator('#billing-rules')).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/\bEnterprise\b/);
  await expect(page.locator('main')).not.toContainText('Your data stays yours');
  await nav.getByRole('link', { name: 'Developers' }).click();
  await expect(page).toHaveURL(`${DOCKET_ORIGIN}/developers/`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'Build against the work graph.',
  );
});

test('Legal table of contents collapses on mobile and stays expanded on desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`${DOCKET_ORIGIN}/terms/`);
  const mobileToc = page.locator('[data-legal-toc]');
  const desktopToc = page.locator('.legal-toc-desktop');
  await expect(mobileToc).toBeVisible();
  await expect(desktopToc).toBeHidden();
  await expect(mobileToc).not.toHaveAttribute('open');
  await mobileToc.locator('summary').click();
  await expect(mobileToc).toHaveAttribute('open', '');
  await mobileToc.getByRole('link', { name: 'Billing and refunds' }).click();
  await expect(mobileToc).not.toHaveAttribute('open');

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(desktopToc).toBeVisible();
  await expect(mobileToc).toBeHidden();
});
