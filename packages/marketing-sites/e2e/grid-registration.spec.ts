import { test, expect, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';

/** Measure actual document frames rather than inferring alignment from CSS tokens. */
async function registration(page: Page) {
  return page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const origin = Number.parseFloat(body.backgroundPositionX);
    const step = Number.parseFloat(body.backgroundSize);
    const selectors = [
      '.header-inner',
      '.brand',
      '.header-actions > .button',
      '.outcome-hero',
      '.outcome-hero h1',
      '.hero-description',
      '.hero-description .actions',
      '.chapter',
      '.app-capture',
      '.app-capture picture',
      '.product-reading-note',
      '.pricing-option',
      '.entry-expectation',
      '.chapter-heading h2',
      '.chapter-heading > p',
      '.plan-scene',
      '.plan-scene figcaption',
      '.plan-lane',
      '.plan-lane h3',
      '.plan-assignment h4',
      '.plan-review',
      '.launch-gate',
      '.launch-gate h4',
      '.gate-checks',
      '.release-target h3',
      '.execution-scene',
      '.scene-title',
      '.assignment-row',
      '.assignment-row h3',
      '.agent-result',
      '.agent-result h3',
      '.execution-note',
      '.change-scene blockquote',
      '.scope-response',
      '.scope-impact',
      '.follow-up',
      '.delivery-result',
      '.delivery-result h3',
      '.delivery-evidence',
      '.delivery-evidence h4',
      '.delivery-evidence > div',
      '.delivery-scene > figcaption',
      '.athena-note',
      '.athena-introduction',
      '.athena-note h2',
      '.athena-briefing-paper',
      '.athena-follow-up',
      '.questions-section',
      '.questions-section > h2',
      '.questions summary',
      '.page-footer',
      '.layer-back',
      '.wordmark-stage',
      '.constructed-word',
      '.layer-front',
      '.footer-invitation',
      '.footer-directory nav',
      '.footer-credit',
    ];
    const distance = (value: number) => Math.abs(value - Math.round(value / step) * step);
    const frames: { selector: string; x: number; y: number; width: number; height: number }[] = [];
    // Full-bleed chapter boundaries share the vertical datum; their page edge
    // is not a content column. Glyph outlines live inside registered frames.
    const isFullBleed = (selector: string, r: DOMRect) =>
      ['.chapter', '.athena-note', '.page-footer'].includes(selector) && r.left === 0;
    // The final boundary can include the viewport's fractional cell. On phones,
    // measure the explicit empty last track, including when intrinsic content grows.
    // This never exempts the wordmark, planes, directory or any content frame.
    const isViewportBoundary = (selector: string, e: Element, r: DOMRect) => {
      if (selector !== '.page-footer') return false;
      if (Math.abs(r.height - innerHeight) < 0.2) return true;
      const rows = getComputedStyle(e).gridTemplateRows.split(' ');
      if (rows.length !== 3) return false;
      const emptyTrack = Number.parseFloat(rows[2]);
      return (
        Math.abs(emptyTrack - (innerHeight % step)) < 0.2 && distance(r.height - emptyTrack) < 0.2
      );
    };
    const frameError = (selector: string, e: Element) => {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height) return [];
      // Sticky navigation has its own moving frame; all document content uses y=0.
      const header = e.closest('.page-header');
      const top = header ? r.top - header.getBoundingClientRect().top : r.top + scrollY;
      frames.push({ selector, x: r.left, y: top, width: r.width, height: r.height });
      const offsets = {
        x: distance(r.left - origin),
        y: distance(top),
        w: distance(r.width),
        h: distance(r.height),
      };
      const fullBleed = isFullBleed(selector, r);
      const misregistered =
        (offsets.x > 0.2 && !fullBleed) ||
        offsets.y > 0.2 ||
        (offsets.w > 0.2 && !fullBleed) ||
        (offsets.h > 0.2 && !isViewportBoundary(selector, e, r));
      if (!misregistered) return [];
      const rect = { x: r.left, y: r.top + scrollY, width: r.width, height: r.height };
      return [{ selector, ...offsets, rect }];
    };
    const errors = selectors.flatMap((selector) =>
      [...document.querySelectorAll(selector)].flatMap((e) => frameError(selector, e)),
    );
    const extraGrids = [...document.querySelectorAll('body *')].flatMap((e) =>
      [null, '::before', '::after'].flatMap((pseudo) => {
        const css = getComputedStyle(e, pseudo);
        return css.backgroundImage.includes('linear-gradient') &&
          css.backgroundSize.includes('24px')
          ? [{ element: e.className, pseudo }]
          : [];
      }),
    );
    return { origin, step, errors, extraGrids, frames };
  });
}

test('Docket registers rendered composition frames to one fixed document grid', async ({
  page,
}) => {
  const reports = [];
  await page.goto('http://127.0.0.1:4174/');
  await page.evaluate(() => document.fonts.ready);
  // Resize the same live document: reloading each width can hide stale geometry.
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    for (const width of [320, 390, 572, 820, 1100, 1440, 1920, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      for (const open of [false, true]) {
        await page.locator('.questions details').evaluateAll((elements, expanded) => {
          elements.forEach((element) => {
            (element as HTMLDetailsElement).open = expanded;
          });
        }, open);
        reports.push({ width, colorScheme, open, ...(await registration(page)) });
      }
    }
  }
  writeFileSync('../../.scratch/grid-registration/audit.json', JSON.stringify(reports, null, 2));
  for (const { width, colorScheme, open, step, errors, extraGrids } of reports) {
    expect({ width, colorScheme, open, step, errors, extraGrids }).toEqual({
      width,
      colorScheme,
      open,
      step: 24,
      errors: [],
      extraGrids: [],
    });
  }
});

test('Docket keeps the drawing datum continuous while scrolling', async ({ page }) => {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('http://127.0.0.1:4174/');
    await page.evaluate(() => {
      document.documentElement.style.scrollBehavior = 'auto';
      return document.fonts.ready;
    });
    const before = await registration(page);
    const position = await page
      .locator('#review')
      .evaluate((element) => element.getBoundingClientRect().top + scrollY);
    // A non-cell scroll distance must not restart or stretch the drawing paper.
    await page.evaluate((y) => {
      scrollTo(0, y + 137);
    }, position);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(1000);
    expect(await registration(page)).toEqual(before);
    await expect(page.locator('body')).toHaveCSS('background-attachment', 'scroll, scroll');
  }
});
