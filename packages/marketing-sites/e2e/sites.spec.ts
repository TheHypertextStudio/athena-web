import { test, expect } from '@playwright/test';
import { injectAxe, getViolations } from 'axe-playwright';

for (const [product, port] of [
  ['athena', 4173],
  ['docket', 4174],
] as const) {
  const origin = `http://127.0.0.1:${port}`;
  const groups = product === 'athena' ? '.closing-directory > div' : '.footer-directory nav';
  test.describe(product, () => {
    for (const colorScheme of ['light', 'dark'] as const) {
      for (const width of product === 'docket'
        ? [1440, 1100, 820, 572, 390, 320]
        : [1440, 820, 390, 320]) {
        test(`${colorScheme}, ${width}px: reading, assets and accessibility`, async ({ page }) => {
          const errors: string[] = [];
          page.on('pageerror', (error) => errors.push(error.message));
          page.on('response', (response) => {
            if (response.url().startsWith(origin) && response.status() >= 400)
              errors.push(`${response.status()} ${response.url()}`);
          });
          await page.setViewportSize({ width, height: 900 });
          await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
          await page.goto(origin);
          await page.evaluate(() => document.fonts.ready);
          if (product === 'docket') {
            const misaligned = await page.evaluate(() => {
              const style = getComputedStyle(document.body);
              const step = Number.parseFloat(style.backgroundSize.split(',').at(-1) ?? '');
              if (!Number.isFinite(step) || step <= 0) throw new Error('Drawing grid is missing');
              const origin = Number.parseFloat(style.backgroundPositionX);
              const selectors = [
                '.outcome-hero h1',
                '.hero-description',
                '.questions-section > h2',
                '.questions summary',
                '.program-outline',
                '.program-outline h2',
                '.outcome-brief',
                '.task-fragment',
                '.task-fragment h3',
                '.chapter-heading h2',
                '.chapter-heading > p',
                '.plan-scene',
                '.plan-lane',
                '.plan-lane h3',
                '.execution-scene',
                '.scene-title strong',
                '.agent-result',
                '.agent-result h3',
                '.scope-response',
                '.scope-impact',
                '.scope-impact h4',
                '.follow-up',
                '.delivery-result',
                '.delivery-result > .status',
                '.delivery-result h3',
                '.delivery-result > p',
                '.delivery-evidence',
                '.delivery-evidence h4',
                '.delivery-evidence > div',
                '.footer-invitation',
                '.footer-directory nav',
              ];
              return selectors.flatMap((selector) =>
                [...document.querySelectorAll(selector)]
                  .filter((element) => element.getBoundingClientRect().width > 0)
                  .map((element) => ({ selector, left: element.getBoundingClientRect().left }))
                  .filter(({ left }) => {
                    const units = (left - origin) / step;
                    return Math.abs(units - Math.round(units)) * step > 1.1;
                  }),
              );
            });
            expect(misaligned).toEqual([]);
          }
          await expect(page.locator('h1')).toBeVisible();
          await expect(
            page.locator('[data-appearance], .illustration-placeholder, .art-brief'),
          ).toHaveCount(0);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          ).toBe(true);
          expect(await page.locator('body').innerText()).not.toMatch(/[↗↳↑↓→←↶↖↘↙]/u);
          expect(await page.locator('.product-illustration').count()).toBeGreaterThanOrEqual(3);
          await expect(page.locator('hypertext-studio-credit a')).toHaveAttribute(
            'href',
            'https://hypertext.studio',
          );
          await injectAxe(page);
          const violations = await getViolations(page, undefined, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
          });
          expect(
            violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })),
          ).toEqual([]);
          expect(errors).toEqual([]);
        });
      }
    }
    test('mobile navigation restores focus and reaches a section', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 720 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto(origin);
      const menu = page.getByRole('button', {
        name: product === 'athena' ? 'Navigation' : 'Menu',
        exact: true,
      });
      const navigation = page.getByRole('navigation', { name: 'Main navigation', exact: true });
      await menu.click();
      await expect(menu).toHaveAttribute('aria-expanded', 'true');
      await expect(navigation.getByRole('link').first()).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(menu).toHaveAttribute('aria-expanded', 'false');
      await expect(menu).toBeFocused();
      await menu.click();
      const first = navigation.getByRole('link').first();
      const firstHasPanel = (await first.getAttribute('data-nav-panel')) !== null;
      let destination = await first.getAttribute('href');
      await first.click();
      if (product === 'docket' && firstHasPanel) {
        const subview = page.locator('[data-mobile-subview-panel]');
        await expect(subview).toBeVisible();
        const subLink = subview.getByRole('link', { name: /All features/i });
        destination = await subLink.getAttribute('href');
        await subLink.click();
      }
      await expect(menu).toHaveAttribute('aria-expanded', 'false');
      if (destination?.startsWith('#')) {
        await expect(page).toHaveURL(`${origin}/${destination}`);
        const heading = await page.locator(`${destination} h2`).first().boundingBox();
        const header = await page.locator('header').boundingBox();
        expect(heading && header && heading.y >= header.y + header.height).toBe(true);
      } else {
        await expect(page).toHaveURL(`${origin}${destination}`);
        await expect(page.locator('h1')).toBeVisible();
        await page.goto(origin);
      }
      const sectionScroll = await page.evaluate(() => scrollY);
      // A locator click can scroll a sticky descendant before pointerdown.
      // Click its visible viewport position to exercise ordinary pointer input.
      const menuBounds = await menu.boundingBox();
      if (!menuBounds) throw new Error('The mobile menu must remain visible after section arrival');
      await page.mouse.click(
        menuBounds.x + menuBounds.width / 2,
        menuBounds.y + menuBounds.height / 2,
      );
      await expect(navigation.getByRole('link').first()).toBeFocused();
      expect(await page.evaluate(() => scrollY)).toBe(sectionScroll);
      await page.keyboard.press('Escape');
      await expect(menu).toBeFocused();
      expect(await page.evaluate(() => scrollY)).toBe(sectionScroll);
      await page.setViewportSize({ width: 1280, height: 800 });
      await expect(menu).toBeHidden();
      await expect(navigation).toBeVisible();
    });
    test('footer groups and links remain reachable through ordinary document scrolling', async ({
      page,
    }) => {
      let destinations: (string | null)[] | undefined;
      for (const width of [1440, 820, 390, 320]) {
        await page.setViewportSize({ width, height: 720 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto(origin);
        const footer = page.locator('body > footer');
        const links = footer.locator(`${groups} a`);
        const current = await links.evaluateAll((elements) =>
          elements.map((e) => e.getAttribute('href')),
        );
        destinations ??= current;
        expect(current).toEqual(destinations);
        expect(await footer.locator(`${groups} h3`).allTextContents()).toEqual(
          product === 'athena'
            ? ['Docket', 'Resources']
            : ['Docket', 'Solutions', 'Disciplines', 'Resources'],
        );
        const utilityLinks = footer.locator(
          product === 'athena' ? '.closing-legal-links a' : '.footer-legal a',
        );
        for (const link of [...(await links.all()), ...(await utilityLinks.all())]) {
          await link.focus();
          await expect(link).toBeInViewport();
        }
        const traps = await footer.evaluate(
          (element) =>
            [...element.querySelectorAll('*')].filter(
              (child) =>
                ['auto', 'scroll'].includes(getComputedStyle(child).overflowY) &&
                child.scrollHeight > child.clientHeight + 1,
            ).length,
        );
        expect(traps).toBe(0);
        await page.keyboard.press('Home');
        await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
      }
    });
    test('content, navigation and finished artwork work without JavaScript', async ({
      browser,
    }) => {
      const context = await browser.newContext({
        javaScriptEnabled: false,
        viewport: { width: 320, height: 720 },
      });
      const page = await context.newPage();
      await page.goto(origin);
      await expect(page.locator('h1')).toBeVisible();
      await expect(
        page.getByRole('navigation', { name: 'Main navigation', exact: true }),
      ).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      if (product === 'docket') {
        await expect(page.locator('.word-contours path').first()).toHaveCSS('fill-opacity', '1');
        await expect(
          page.locator('.page-footer form, .page-footer input, .page-footer textarea'),
        ).toHaveCount(0);
        await expect(page.locator('.footer-invitation .button')).toHaveAttribute(
          'href',
          /^https:\/\/app\.clearthedocket\.com\/?$/,
        );
      }
      await context.close();
    });
  });
}

test('Docket keeps full navigation at compact desktop widths and closes the phone disclosure on expansion', async ({
  page,
}) => {
  await page.goto('http://127.0.0.1:4174/');
  const menu = page.getByRole('button', { name: 'Menu', exact: true, includeHidden: true });
  const navigation = page.getByRole('navigation', { name: 'Main navigation', exact: true });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const mobileHeader = await page.locator('header').evaluate((element) => {
      const inner = element.querySelector('.header-inner');
      const brandElement = element.querySelector('.brand');
      const ctaElement = element.querySelector('#header-primary-cta');
      const menuElement = element.querySelector('.menu-button');
      if (!inner || !brandElement || !ctaElement || !menuElement) return null;
      const innerRect = inner.getBoundingClientRect();
      const brand = brandElement.getBoundingClientRect();
      const cta = ctaElement.getBoundingClientRect();
      const menuRect = menuElement.getBoundingClientRect();
      return {
        height: element.getBoundingClientRect().height,
        brandAtStart: Math.abs(brand.left - innerRect.left) <= 2,
        ctaAfterBrand: brand.right < cta.left,
        menuAfterCta: cta.right < menuRect.left,
        menuAtEnd: Math.abs(menuRect.right - innerRect.right) <= 2,
      };
    });
    expect(mobileHeader).toEqual({
      height: 48,
      brandAtStart: true,
      ctaAfterBrand: true,
      menuAfterCta: true,
      menuAtEnd: true,
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect
    .poll(async () => {
      const rect = await page.locator('[data-nav-sheet]').boundingBox();
      return rect ? Math.abs(rect.y - 48) : 999;
    })
    .toBeLessThanOrEqual(1);
  const fullScreenNav = await page.locator('[data-nav-sheet]').evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      borderRadius: getComputedStyle(element).borderRadius,
    };
  });
  expect(fullScreenNav.x).toBe(0);
  expect(Math.abs(fullScreenNav.y - 48)).toBeLessThanOrEqual(1);
  expect(Math.abs(fullScreenNav.width - 390)).toBeLessThanOrEqual(1);
  expect(Math.abs(fullScreenNav.height - (844 - 48))).toBeLessThanOrEqual(1);
  expect(fullScreenNav.borderRadius).toBe('0px');
  for (const width of [741, 800, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(menu).toBeHidden();
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await expect(navigation).toBeVisible();
    const geometry = await page.locator('header').evaluate((element) => {
      const brandElement = element.querySelector('.brand');
      const links = [...element.querySelectorAll('nav a')].map((link) =>
        link.getBoundingClientRect(),
      );
      const actionElement = element.querySelector('.button');
      const first = links.at(0);
      const last = links.at(-1);
      if (!brandElement || !actionElement || !first || !last) {
        return { fits: false, height: 0 };
      }
      const brand = brandElement.getBoundingClientRect();
      const action = actionElement.getBoundingClientRect();
      return {
        fits: brand.right < first.left && last.right < action.left && action.right <= innerWidth,
        height: element.getBoundingClientRect().height,
      };
    });
    expect(geometry.fits).toBe(true);
    if (width === 1440) {
      expect(geometry.height).toBe(72);
      const panel = page.locator('[data-desktop-nav-panel]');
      await navigation.getByRole('link', { name: 'Solutions' }).hover();
      await expect(panel).toBeVisible();
      const panelBox = await panel.boundingBox();
      expect(panelBox && panelBox.height > 150 && panelBox.height < 420).toBe(true);
      await expect(panel.getByRole('link', { name: /Individuals/ })).toBeVisible();
      await expect(panel.getByRole('link', { name: /Engineering/ })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
    }
  }
  await page.setViewportSize({ width: 740, height: 844 });
  await expect(menu).toBeVisible();
  await expect(navigation).toBeHidden();
});
