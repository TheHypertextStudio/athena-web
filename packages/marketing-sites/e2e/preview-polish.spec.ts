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

test('Docket gives the opening screen to its value proposition', async ({ page }) => {
  for (const width of [390, 572, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('http://127.0.0.1:4174/');
    const hero = page.locator('.outcome-hero');
    const bounds = await hero.boundingBox();
    expect(bounds?.height).toBeLessThan(850);
    await expect(hero.getByRole('link', { name: 'Start with Docket' })).toBeInViewport();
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
    const policy = readFileSync(
      new URL('../../../apps/docket-site/public/_headers', import.meta.url),
      'utf8',
    ).match(/Content-Security-Policy: ([^\n]+)/)?.[1];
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
    const outlines = await mark
      .locator('.word-contours path')
      .evaluateAll((es) => es.map((e) => e.getAnimations()[0].effect!.getTiming()));
    const builds = await mark
      .locator('.letter-sections')
      .evaluateAll((es) =>
        es.map((e) => [...e.children].map((p) => p.getAnimations()[0].effect!.getTiming())),
      );
    for (let letter = 0; letter < 6; letter++) {
      expect(builds[letter].length).toBeGreaterThanOrEqual(3);
      expect(Number(builds[letter][0].delay)).toBeCloseTo(
        Number(outlines[letter].delay) + Number(outlines[letter].duration),
        4,
      );
      if (letter > 0) {
        const preceding = builds[letter - 1].at(-1)!;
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
      (e, t) =>
        e.getAnimations({ subtree: true }).forEach((a) => {
          a.pause();
          a.currentTime = t;
        }),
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
      await mark.evaluate(
        (e, t) =>
          e.getAnimations({ subtree: true }).forEach((a) => {
            a.pause();
            a.currentTime = t;
          }),
        time,
      );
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
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.goto('http://127.0.0.1:4174/#athena');
    const section = page.locator('#athena');
    await expect(section.getByRole('heading', { level: 2 })).toContainText(
      'Your digital chief of staff.',
    );
    const link = section.getByRole('link', { name: 'Explore Athena', exact: true });
    await expect(link).toHaveAttribute('href', 'http://localhost:4173/');
    const introduction = await section.locator('.athena-introduction').boundingBox();
    const explanation = await section.locator('.athena-product-copy').boundingBox();
    if (!introduction || !explanation)
      throw new Error('Athena needs its own positioning, explanation and action');
    if (width > 900) expect(introduction.x + introduction.width < explanation.x).toBe(true);
    else expect(introduction.y + introduction.height < explanation.y).toBe(true);
    const bounds = await section.boundingBox();
    expect(bounds && bounds.height).toBeGreaterThan(350);
    await expect(section.locator('.athena-briefing')).toHaveCount(0);
    await expect(section.locator('.athena-product-copy')).toContainText('shared source of truth');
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
    for (const width of [521, 572, 700, 820, 1100, 1440]) {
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

test('Docket gives smaller-phone links room without reducing their type', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('http://127.0.0.1:4174/#footer');
    await page.evaluate(() => document.fonts.ready);
    const links = page.locator('.footer-directory a');
    for (const link of await links.all()) {
      expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(32);
      await expect(link).toHaveCSS('font-size', '16px');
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
        groupSpacing: groups.slice(0, 2).map((group, index) => {
          const heading = group.querySelector('h3');
          const links = Array.from(group.querySelectorAll('a'));
          const following = groups[index + 2]?.querySelector('h3');
          if (!heading || !links.length || !following)
            throw new Error('The directory groups are incomplete');
          return {
            headingGap:
              links[0].getBoundingClientRect().top - heading.getBoundingClientRect().bottom,
            groupGap:
              following.getBoundingClientRect().top -
              links[links.length - 1].getBoundingClientRect().bottom,
          };
        }),
      };
    });
    expect(geometry.columns).toBe(2);
    insets.set(width, geometry.rearInset);
    expect(geometry.directoryWidth).toBeLessThanOrEqual(768);
    for (const spacing of geometry.groupSpacing) {
      expect(spacing.headingGap).toBeLessThanOrEqual(16);
      expect(spacing.groupGap).toBeGreaterThanOrEqual(spacing.headingGap + 24);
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

for (const colorScheme of ['light', 'dark'] as const) {
  test(`Docket fills the viewport with responsive planes and a two-column directory in ${colorScheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const clearances = new Map<string, number>();
    for (const [width, height] of [
      [390, 800],
      [390, 844],
      [572, 900],
      [572, 1104],
      [572, 1200],
      [704, 1024],
      [768, 1024],
      [820, 900],
      [820, 1180],
      [1024, 1366],
      [1100, 900],
      [1440, 720],
      [1440, 900],
      [1440, 1200],
      [1920, 720],
      [1920, 1104],
      [2560, 900],
    ]) {
      await page.setViewportSize({ width, height });
      await page.goto('http://127.0.0.1:4174/#footer');
      await page.evaluate(() => document.fonts.ready);
      const footer = page.locator('.page-footer');
      const rear = await footer.locator('.layer-back').boundingBox();
      const front = await footer.locator('.layer-front').boundingBox();
      const word = await footer.locator('.constructed-word').boundingBox();
      const bounds = await footer.boundingBox();
      const invitation = await footer.locator('.footer-invitation').boundingBox();
      const directory = await footer.locator('.footer-directory').boundingBox();
      if (!rear || !front || !word || !bounds || !invitation || !directory)
        throw new Error('The logo, invitation and directory must form one visible footer');
      const title = await footer.locator('.footer-invitation h2').boundingBox();
      const subtitle = await footer.locator('.footer-invitation p').boundingBox();
      const action = await footer.locator('.footer-invitation .button').boundingBox();
      if (!title || !subtitle || !action)
        throw new Error('The invitation must contain copy and an action');
      const copyGap = subtitle.y - title.y - title.height;
      const actionGap = action.y - subtitle.y - subtitle.height;
      expect(copyGap).toBeGreaterThanOrEqual(0);
      expect(actionGap).toBeGreaterThan(copyGap);
      expect(word.x).toBeCloseTo(invitation.x, 1);
      const firstGroup = await footer.locator('.footer-directory nav').nth(0).boundingBox();
      const nextGroup = await footer.locator('.footer-directory nav').nth(2).boundingBox();
      if (!firstGroup || !nextGroup)
        throw new Error('Both rows of directory groups must be visible');
      const groupGap = nextGroup.y - firstGroup.y - firstGroup.height;
      expect(groupGap).toBeLessThanOrEqual(72);
      expect(groupGap).toBeLessThanOrEqual(invitation.y - word.y - word.height);
      const clearance = word.y - rear.y;
      clearances.set(`${width}x${height}`, clearance);
      expect(clearance).toBeGreaterThanOrEqual(width > 1100 ? 72 : 48);
      // The proportional cap follows the layout's whole-cell rounding.
      expect(clearance).toBeLessThanOrEqual(Math.ceil((height * 0.3) / 24) * 24);
      expect(clearance % 24).toBeCloseTo(0, 1);
      if (width <= 700 && height < 844) {
        // Readable targets take precedence over squeezing a short phone into one screen.
        expect(bounds.height).toBeGreaterThanOrEqual(height);
        expect(bounds.height).toBeLessThanOrEqual(height + 48);
      } else expect(bounds.height).toBeCloseTo(height, 1);
      const columns = await footer
        .locator('.footer-directory')
        .evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length);
      expect(columns).toBe(2);
      if (width > 1100) {
        expect(rear.x + rear.width - front.x).toBeCloseTo(48, 1);
        expect(directory.x).toBeGreaterThan(invitation.x + invitation.width);
        const mainColumns = await footer.evaluate(
          (e) => getComputedStyle(e).gridTemplateColumns.split(' ').length,
        );
        expect(mainColumns).toBe(2);
      } else {
        expect(invitation.y - word.y - word.height).toBeGreaterThanOrEqual(24);
        expect(rear.y + rear.height - front.y).toBeCloseTo(48, 1);
        const ctaClearance = front.y - invitation.y - invitation.height;
        expect(ctaClearance).toBeGreaterThan(invitation.y - word.y - word.height);
        if (height >= 1100 && width <= 700) {
          expect(front.y - bounds.y).toBeLessThanOrEqual(height * 0.56);
          expect(directory.height).toBeGreaterThanOrEqual(height * 0.34);
          const link = footer.locator('.footer-directory a').first();
          expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(36);
          await expect(link).toHaveCSS('font-size', '16px');
        }
      }
      await expect(footer.locator('.footer-directory nav')).toHaveCount(4);
      await expect(footer.locator('.footer-directory h3')).toHaveText([
        'Docket',
        'Resources',
        'Athena',
        'Company',
      ]);
      await expect(footer.locator('form, input, textarea, .agent-connection')).toHaveCount(0);
      await expect(footer.locator('.footer-invitation .button')).toHaveText('Get started');
      await expect(footer.getByRole('link', { name: 'Open Docket', exact: true })).toHaveCount(0);
      await footer.locator('.footer-invitation .button').focus();
      await page.keyboard.press('End');
      await expect(page.locator('.page-header')).toHaveClass(/at-footer/);
      await expect(footer.locator('hypertext-studio-credit a')).toBeInViewport();
      await footer.screenshot({
        path: `../../.scratch/hosted-sites/docket-footer-${colorScheme}-${width}x${height}.png`,
      });
    }
    expect(clearances.get('1440x720')).toBeLessThan(clearances.get('1440x900')!);
    expect(clearances.get('1440x900')).toBeLessThan(clearances.get('1440x1200')!);
    expect(clearances.get('820x900')).not.toEqual(clearances.get('1440x900'));
  });
}

test('Docket uses square drafting cells and clear registered reading planes', async ({ page }) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    for (const width of [1440, 572, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('http://127.0.0.1:4174/');
      await page.evaluate(() => document.fonts.ready);
      const grid = await page.locator('body').evaluate((e) => {
        const css = getComputedStyle(e);
        return { size: css.backgroundSize, image: css.backgroundImage, x: css.backgroundPositionX };
      });
      expect(grid.image.match(/linear-gradient/g)).toHaveLength(2);
      const axes = grid.size.split(',')[0].trim().split(/\s+/).map(Number.parseFloat);
      expect(axes[0]).toBeCloseTo(axes[1], 3);
      const reading = page.locator(
        '.chapter-heading h2, .chapter-heading > p, .questions-section, .delivery-result, .delivery-scene > figcaption, .outcome-hero',
      );
      const bad = await reading.evaluateAll((elements) =>
        elements
          .filter((e) => {
            const css = getComputedStyle(e);
            return css.backgroundImage !== 'none' || css.backgroundColor === 'rgba(0, 0, 0, 0)';
          })
          .map((e) => e.className || e.tagName),
      );
      expect(bad).toEqual([]);
      await page.screenshot({
        path: `../../.scratch/hosted-sites/docket-opening-${colorScheme}-${width}.png`,
      });
      for (const section of ['questions', 'review']) {
        const element = page.locator(`#${section}`);
        await element.scrollIntoViewIfNeeded();
        await element.screenshot({
          path: `../../.scratch/hosted-sites/docket-${section}-${colorScheme}-${width}.png`,
        });
      }
    }
  }
});

for (const appearance of ['light', 'dark'] as const) {
  test(`Docket composes related native UI and explains the offer in ${appearance}`, async ({
    page,
  }) => {
    for (const width of [360, 572, 768, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: appearance });
      await page.goto('http://127.0.0.1:4174/');
      const hero = page.locator('.outcome-hero');
      await expect(hero.getByRole('heading', { level: 1 })).toContainText('One source of truth.');
      await hero.getByRole('link', { name: 'Plans and pricing' }).click();
      await expect(page).toHaveURL(/#pricing$/);
      const offer = page.locator('#pricing');
      await expect(offer).toContainText('Free');
      await expect(offer).toContainText('$8');
      await expect(offer).toContainText('per organization / month');
      await expect(offer.getByRole('link', { name: 'Get started', exact: true })).toHaveAttribute(
        'href',
        /^https:\/\/clearthedocket\.com\/(?:open|sign-up)$/,
      );
      for (const capture of await page.locator('.app-capture').all()) {
        await capture.scrollIntoViewIfNeeded();
        await expect(capture.locator('picture')).toHaveCount(2);
        await expect(capture.locator('figcaption, button, input, [role="button"]')).toHaveCount(0);
        for (const img of await capture.locator('img').all()) {
          await expect
            .poll(() => img.evaluate((e: HTMLImageElement) => e.complete && e.naturalWidth > 0))
            .toBe(true);
          await expect(img).toHaveAttribute('alt', /\S.{15}/);
          expect(await img.evaluate((e: HTMLImageElement) => e.currentSrc)).toMatch(
            new RegExp(`-${appearance}-[a-f0-9]{8}\\.webp$`),
          );
        }
        const scene = await capture.evaluate((element) => {
          const rect = (e: Element) => {
            const r = e.getBoundingClientRect();
            return {
              x: r.x,
              y: r.y,
              right: r.right,
              bottom: r.bottom,
              width: r.width,
              height: r.height,
            };
          };
          const pictures = [...element.querySelectorAll('picture')];
          return {
            kind: element.classList.contains('plan-capture')
              ? 'plan'
              : element.classList.contains('portfolio-capture')
                ? 'portfolio'
                : 'task',
            field: rect(element),
            background: getComputedStyle(element).backgroundColor,
            copy: rect(element.parentElement!.querySelector('.chapter-heading')!),
            views: pictures.map((picture) => {
              const image = picture.querySelector('img')!;
              const r = rect(image);
              const style = getComputedStyle(picture);
              return {
                ...rect(picture),
                imageBottom: r.bottom,
                radius: Number.parseFloat(style.borderRadius),
                overflow: style.overflow,
                nativeRatio: Math.abs(
                  r.width / r.height - image.naturalWidth / image.naturalHeight,
                ),
                bottomSpace: rect(picture).bottom - r.bottom,
                fillsWidth: r.width === rect(picture).width,
              };
            }),
          };
        });
        expect(scene.background).not.toBe('rgba(0, 0, 0, 0)');
        const [main, detail] = scene.views;
        for (const view of scene.views) {
          expect(view.radius).toBe(0);
          expect(view.overflow).toBe('hidden');
          expect(view.fillsWidth).toBe(true);
          expect(view.nativeRatio).toBeLessThan(0.01);
          expect(view.bottomSpace).toBeGreaterThanOrEqual(-0.1);
          expect(view.bottomSpace).toBeLessThan(scene.kind === 'task' && view === main ? 48 : 24);
          // The containing scene has intentional insets; no UI spills into copy or offscreen.
          expect(view.x - scene.field.x).toBeGreaterThanOrEqual(24);
          expect(scene.field.right - view.right).toBeGreaterThanOrEqual(24);
          expect(view.y - scene.field.y).toBeGreaterThanOrEqual(24);
          expect(scene.field.bottom - view.bottom).toBeGreaterThanOrEqual(24);
          expect(view.x).toBeGreaterThanOrEqual(0);
          expect(view.right).toBeLessThanOrEqual(width);
        }
        // Related UI stays grouped through a visible material overlap.
        expect(Math.min(main.right, detail.right) - Math.max(main.x, detail.x)).toBeGreaterThan(0);
        expect(Math.min(main.bottom, detail.bottom) - Math.max(main.y, detail.y)).toBeGreaterThan(
          0,
        );
        // The task's criteria overlap its blank tail, never its owner/status pixels.
        if (scene.kind === 'task') expect(detail.y - main.imageBottom).toBeGreaterThanOrEqual(-0.1);
        if (width > 1100 && scene.kind === 'plan') {
          expect(scene.field.x - scene.copy.right).toBe(48);
          expect(scene.field.y).toBe(scene.copy.y);
        } else if (width > 1100 && scene.kind === 'task') {
          expect(scene.copy.x - scene.field.right).toBe(48);
          expect(scene.copy.y).toBe(scene.field.y);
        } else {
          expect(scene.field.y - scene.copy.bottom).toBe(48);
          expect(scene.field.x).toBe(scene.copy.x - (width <= 700 ? 24 : 0));
        }
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
        false,
      );
    }
  });
}
