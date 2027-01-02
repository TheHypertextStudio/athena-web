import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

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
    await page.evaluate(
      (y) => {
        scrollTo(0, y);
      },
      top - 900 * 0.3,
    );
    await expect
      .poll(() => stage.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--reveal'))))
      .toBeGreaterThan(0.3);
    await page.evaluate((y) => {
      scrollTo(0, y);
    }, top);
    await expect
      .poll(() => stage.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--reveal'))))
      .toBe(1);
  }
});

test('Docket gives the opening screen to its value proposition', async ({ page }) => {
  for (const width of [390, 572, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('http://127.0.0.1:4174/');
    const hero = page.locator('.outcome-hero');
    const bounds = await hero.boundingBox();
    expect(bounds?.height).toBeLessThan(850);
    await expect(hero.getByRole('link', { name: 'Get started' })).toBeInViewport();
    await expect(hero.locator('.product-illustration')).toHaveCount(0);
    const firstDrawing = await page.locator('.product-illustration').first().boundingBox();
    expect(bounds && firstDrawing && firstDrawing.y >= bounds.y + bounds.height).toBe(true);
    await page.screenshot({ path: `../../.scratch/hosted-sites/docket-hero-${width}.png` });
  }
});

for (const width of [390, 1440]) {
  test(`Docket assembles opaque geometric sections in a continuous sequence at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const headers = readFileSync(
      new URL('../../../apps/docket-site/public/_headers', import.meta.url),
      'utf8',
    );
    const policy = /Content-Security-Policy: ([^\n]+)/.exec(headers)?.[1];
    if (!policy) throw new Error('The hosted content security policy is required');
    await page.route('http://127.0.0.1:4174/', async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'content-security-policy': policy },
      });
    });
    await page.goto('http://127.0.0.1:4174/');
    const mark = page.locator('.constructed-word');
    await mark.scrollIntoViewIfNeeded();
    const contour = mark.locator('.word-contours path').first();
    const sections = mark.locator('.word-solids .fill-section');
    await expect.poll(() => contour.evaluate((e) => e.getAnimations().length)).toBe(1);
    await expect(mark.locator('mask')).toHaveCount(0);
    await expect(mark.locator('.word-contours path')).toHaveCount(6);
    await expect(mark.locator('.word-solids path')).toHaveCount(0);
    expect(await sections.count()).toBeGreaterThanOrEqual(18);
    const outlines = await mark.locator('.word-contours path').evaluateAll((es) =>
      es.map((e) => {
        const effect = e.getAnimations()[0]?.effect;
        if (!effect) throw new Error('Expected contour animation effect');
        return effect.getTiming();
      }),
    );
    const builds = await mark.locator('.letter-sections').evaluateAll((es) =>
      es.map((e) =>
        [...e.children].map((p) => {
          const effect = p.getAnimations()[0]?.effect;
          if (!effect) throw new Error('Expected section animation effect');
          return effect.getTiming();
        }),
      ),
    );
    for (let letter = 0; letter < 6; letter++) {
      expect(builds[letter].length).toBeGreaterThanOrEqual(3);
      expect(Number(builds[letter][0].delay)).toBeCloseTo(
        Number(outlines[letter].delay) + Number(outlines[letter].duration),
        4,
      );
      if (letter > 0) {
        const preceding = builds[letter - 1].at(-1);
        if (!preceding) throw new Error('Expected preceding letter timing');
        expect(Number(builds[letter][0].delay)).toBeGreaterThan(
          Number(builds[letter - 1][0].delay),
        );
        expect(Number(builds[letter][0].delay)).toBeLessThan(
          Number(preceding.delay) + Number(preceding.duration),
        );
      }
    }
    // Fill area must grow as solid sections. Neither alpha nor contour width may animate.
    const first = builds[0][0];
    await mark.evaluate(
      (e, t) => {
        e.getAnimations({ subtree: true }).forEach((a) => {
          a.pause();
          a.currentTime = t;
        });
      },
      Number(first.delay) + Number(first.duration) / 2,
    );
    const piece = sections.first();
    await expect(piece).toHaveCSS('opacity', '1');
    await expect(piece).toHaveCSS('fill-opacity', '1');
    await expect(piece).toHaveCSS('stroke', 'none');
    await expect(contour).toHaveCSS('stroke-width', '6px');
    const scale = await piece.evaluate((e) => {
      const m = new DOMMatrix(getComputedStyle(e).transform);
      return Math.min(m.a, m.d);
    });
    expect(scale).toBeGreaterThan(0);
    expect(scale).toBeLessThan(1);
    const incorrectTracks = await mark.evaluate((e) =>
      e
        .getAnimations({ subtree: true })
        .flatMap((a) =>
          (a.effect as KeyframeEffect)
            .getKeyframes()
            .filter(
              (k) =>
                k.opacity !== undefined ||
                k.fillOpacity !== undefined ||
                k.strokeWidth !== undefined,
            ),
        ),
    );
    expect(incorrectTracks).toEqual([]);
    for (const time of [300, 500, 650, 850, 1100, 1350, 1700]) {
      await mark.evaluate((e, t) => {
        e.getAnimations({ subtree: true }).forEach((a) => {
          a.pause();
          a.currentTime = t;
        });
      }, time);
      await mark.screenshot({
        path: `../../.scratch/hosted-sites/docket-sections-${width}-${time}.png`,
      });
      await expect(contour).toHaveCSS('stroke-width', '6px');
    }
    await expect(contour).toHaveCSS('stroke-dashoffset', '0px');
    await page.keyboard.press('Home');
    await expect(page.locator('.page-footer')).toHaveClass(/motion-pending/);
    await mark.scrollIntoViewIfNeeded();
    await expect
      .poll(() => contour.evaluate((e) => e.getAnimations().some((a) => a.playState === 'running')))
      .toBe(true);
  });
}

test('Docket gives Athena a complete companion-product section on phone and desktop', async ({
  page,
}) => {
  const athenaEnabled =
    (process.env['PUBLIC_ATHENA_ENABLED'] ?? process.env['PUBLIC_ABOUT_ATHENA_ENABLED']) === 'true';
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.goto('http://127.0.0.1:4174/#athena');
    const section = page.locator('#athena');
    if (!athenaEnabled) {
      await expect(section).toHaveCount(0);
      continue;
    }
    await expect(section.getByRole('heading', { level: 2 })).toContainText(
      'Your digital chief of staff, working from the same plan.',
    );
    const link = section.getByRole('link', { name: 'Explore Athena', exact: true });
    await expect(link).toHaveAttribute('href', 'http://127.0.0.1:4173/');
    const introduction = await section.locator('.athena-introduction').boundingBox();
    const briefing = await section.locator('.athena-briefing').boundingBox();
    const paper = section.locator('.athena-briefing-paper');
    if (!introduction || !briefing)
      throw new Error('Athena needs its positioning introduction and briefing specimen');
    if (width > 900) expect(introduction.x + introduction.width < briefing.x).toBe(true);
    else expect(introduction.y + introduction.height < briefing.y).toBe(true);
    const bounds = await section.boundingBox();
    expect(bounds?.height).toBeGreaterThan(350);
    await expect(paper).toBeVisible();
    await expect(paper).toHaveCSS('border-top-right-radius', width > 900 ? '72px' : '72px');
    await expect(section.locator('.athena-follow-up')).toBeVisible();
    await expect(section.locator('.athena-product-copy')).toContainText('early access');
    await section.screenshot({ path: `../../.scratch/hosted-sites/athena-companion-${width}.png` });
    await link.focus();
    await expect(link).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
});

test('Docket keeps header labels separate and shields them from scrolled content', async ({
  page,
}) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    for (const width of [741, 820, 1100, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('http://127.0.0.1:4174/');
      await page.evaluate(() => document.fonts.ready);
      const header = page.locator('.page-header');
      await expect(header).not.toHaveClass(/is-scrolled/);
      await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      const labels = await header.locator('nav a').evaluateAll((links) =>
        links.map((e) => {
          const range = document.createRange();
          range.selectNodeContents(e);
          const r = range.getBoundingClientRect();
          return { left: r.left, right: r.right };
        }),
      );
      for (let i = 1; i < labels.length; i++) {
        expect(labels[i].left - labels[i - 1].right).toBeGreaterThanOrEqual(16);
      }
      await page.locator('#planning').scrollIntoViewIfNeeded();
      await expect(header).toHaveClass(/is-scrolled/);
      await expect(header).toHaveCSS(
        'background-color',
        await page.locator('body').evaluate((e) => getComputedStyle(e).backgroundColor),
      );
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({
        path: `../../.scratch/hosted-sites/docket-header-${colorScheme}-${width}.png`,
      });
    }
  }
});

test('Docket keeps the desktop wordmark and invitation together', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const height of [720, 900, 1200]) {
    await page.setViewportSize({ width: 1440, height });
    await page.goto('http://127.0.0.1:4174/#footer');
    await page.evaluate(() => document.fonts.ready);
    const footer = page.locator('.page-footer');
    const word = await footer.locator('.constructed-word').boundingBox();
    const invitation = await footer.locator('.footer-invitation').boundingBox();
    const rear = await footer.locator('.layer-back').boundingBox();
    if (!word || !invitation || !rear) throw new Error('The closing invitation must be visible');
    const gap = invitation.y - word.y - word.height;
    expect(gap).toBeGreaterThanOrEqual(48);
    expect(gap).toBeLessThanOrEqual(96);
    const above = word.y - rear.y;
    const below = rear.y + rear.height - invitation.y - invitation.height;
    expect(Math.abs(above - below)).toBeLessThanOrEqual(48);
  }
});

test('Docket keeps smaller-phone footer links compact and readable', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('http://127.0.0.1:4174/#footer');
    await page.evaluate(() => document.fonts.ready);
    const links = page.locator('.footer-directory a');
    for (const link of await links.all()) {
      const box = await link.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(28);
      expect(box?.height).toBeLessThanOrEqual(36);
      const fontSize = await link.evaluate((el) =>
        Number.parseFloat(getComputedStyle(el).fontSize),
      );
      expect(fontSize).toBeGreaterThanOrEqual(14);
    }
  }
});

test('Docket gives its footer panels responsive insets and keeps directory lists grouped', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('http://127.0.0.1:4174/#footer');
  await page.evaluate(() => document.fonts.ready);
  const insets = new Map<number, number>();
  for (const width of [390, 768, 1440, 1920, 2560]) {
    await page.setViewportSize({ width, height: 1104 });
    const geometry = await page.locator('.page-footer').evaluate((footer) => {
      const element = (selector: string) => {
        const match = footer.querySelector(selector);
        if (!match) throw new Error(`The footer is missing ${selector}`);
        return match;
      };
      const rear = element('.layer-back').getBoundingClientRect();
      const front = element('.layer-front').getBoundingClientRect();
      const directory = element('.footer-directory').getBoundingClientRect();
      const credit = element('.footer-credit').getBoundingClientRect();
      const groups = Array.from(footer.querySelectorAll('.footer-directory nav'));
      return {
        rearInset: element('.footer-identity').getBoundingClientRect().left - rear.left,
        frontInset: directory.left - front.left,
        frontTop: directory.top - front.top,
        frontBottom: front.bottom - credit.bottom,
        directoryWidth: directory.width,
        columns: getComputedStyle(element('.footer-directory')).gridTemplateColumns.split(' ')
          .length,
        groupSpacing: groups.map((group) => {
          const heading = group.querySelector('h3');
          const links = Array.from(group.querySelectorAll('a'));
          if (!heading || !links.length) throw new Error('The directory groups are incomplete');
          return {
            headingGap:
              links[0].getBoundingClientRect().top - heading.getBoundingClientRect().bottom,
          };
        }),
      };
    });
    expect(geometry.columns).toBe(2);
    insets.set(width, geometry.rearInset);
    expect(geometry.directoryWidth).toBeLessThanOrEqual(768);
    for (const spacing of geometry.groupSpacing) {
      expect(spacing.headingGap).toBeLessThanOrEqual(16);
    }
    if (width >= 1440) {
      for (const inset of [
        geometry.rearInset,
        geometry.frontInset,
        geometry.frontTop,
        geometry.frontBottom,
      ]) {
        expect(inset).toBeGreaterThanOrEqual(48);
        expect(inset % 24).toBeCloseTo(0, 1);
      }
    }
  }
  const desktopInset = insets.get(1440),
    wideInset = insets.get(1920),
    largestInset = insets.get(2560);
  if (desktopInset === undefined || wideInset === undefined || largestInset === undefined)
    throw new Error('All desktop sizes must supply a measured inset');
  expect(wideInset).toBeGreaterThan(desktopInset);
  expect(largestInset).toBeGreaterThan(wideInset);
});

test('Docket lets the footer and wordmark grow with wide desktop space', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('http://127.0.0.1:4174/#footer');
  await page.evaluate(() => document.fonts.ready);
  let previousWordWidth = 0;
  for (const width of [1440, 1680, 1920, 2560]) {
    await page.setViewportSize({ width, height: 1104 });
    const geometry = await page.locator('.page-footer').evaluate((footer) => {
      const rear = footer.querySelector('.layer-back');
      const front = footer.querySelector('.layer-front');
      const word = footer.querySelector('.constructed-word');
      const heading = footer.querySelector('.footer-copy h2');
      if (!rear || !front || !word || !heading)
        throw new Error('The closing composition is incomplete');
      return {
        canvas: front.getBoundingClientRect().right - rear.getBoundingClientRect().left,
        wordWidth: word.getBoundingClientRect().width,
        overlap: rear.getBoundingClientRect().right - front.getBoundingClientRect().left,
        lines:
          heading.getBoundingClientRect().height /
          Number.parseFloat(getComputedStyle(heading).lineHeight),
        footerHeight: footer.getBoundingClientRect().height,
      };
    });
    expect(geometry.canvas).toBeGreaterThan(width * 0.85);
    expect(geometry.wordWidth).toBeGreaterThan(previousWordWidth);
    expect(geometry.overlap).toBeCloseTo(48, 1);
    expect(geometry.footerHeight).toBe(1104);
    if (width >= 1920) {
      // The wordmark grows inside the panel's responsive edge insets.
      expect(geometry.wordWidth).toBeGreaterThan(width * 0.34);
      expect(geometry.lines).toBe(1);
    }
    previousWordWidth = geometry.wordWidth;
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
});

test('Docket expands its stacked footer through tablet widths without changing its grouping', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('http://127.0.0.1:4174/#footer');
  await page.evaluate(() => document.fonts.ready);
  let previousSize = 0;
  let previousWidth = 0;
  for (const width of [572, 699, 700, 701, 768, 820, 899, 900, 901, 1024, 1100]) {
    await page.setViewportSize({ width, height: 1180 });
    const geometry = await page.locator('.page-footer').evaluate((footer) => {
      const element = (selector: string) => {
        const match = footer.querySelector(selector);
        if (!match) throw new Error(`The footer is missing ${selector}`);
        return match;
      };
      const rect = (selector: string) => element(selector).getBoundingClientRect();
      const rear = rect('.layer-back'),
        front = rect('.layer-front');
      const heading = element('.footer-copy h2');
      return {
        columns: getComputedStyle(footer).gridTemplateColumns.split(' ').length,
        directoryColumns: getComputedStyle(element('.footer-directory')).gridTemplateColumns.split(
          ' ',
        ).length,
        overlap: rear.bottom - front.top,
        wordWidth: rect('.constructed-word').width,
        headingSize: Number.parseFloat(getComputedStyle(heading).fontSize),
        headingLines:
          heading.getBoundingClientRect().height /
          Number.parseFloat(getComputedStyle(heading).lineHeight),
      };
    });
    expect(geometry.columns, `stacked at ${width}px`).toBe(1);
    expect(geometry.directoryColumns).toBe(2);
    expect(geometry.overlap).toBeCloseTo(48, 1);
    expect(geometry.wordWidth).toBeLessThanOrEqual(528);
    expect(geometry.headingLines).toBe(1);
    expect(geometry.headingSize).toBeGreaterThanOrEqual(previousSize);
    if (previousWidth) {
      // The shared fluid scale must not swap type sizes at a phone/tablet breakpoint.
      expect(geometry.headingSize - previousSize).toBeLessThanOrEqual(
        (width - previousWidth) * 0.043,
      );
    }
    previousSize = geometry.headingSize;
    previousWidth = width;
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
});
