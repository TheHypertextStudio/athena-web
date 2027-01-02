import { test, expect, type Locator, type Page } from '@playwright/test';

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
      const reading = page.locator('.outcome-hero, .questions-section');
      const bad = await reading.evaluateAll((elements) =>
        elements
          .filter((e) => {
            const css = getComputedStyle(e);
            return css.backgroundImage !== 'none' || css.backgroundColor === 'rgba(0, 0, 0, 0)';
          })
          .map((e) => e.getAttribute('class') ?? e.tagName),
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

/** Follow the hero's pricing link and check the stated offer and its entry link. */
async function expectOffer(page: Page) {
  const hero = page.locator('.outcome-hero');
  await expect(hero.getByRole('heading', { level: 1 })).toContainText(
    'Plan projects and daily schedules in one workspace.',
  );
  const offer = page.locator('#pricing');
  await offer.scrollIntoViewIfNeeded();
  await expect(offer).toContainText('Free');
  await expect(offer).toContainText('$8');
  await expect(offer).toContainText('per month');
  await expect(offer).toContainText('Docket for Teams');
  await expect(offer).toContainText('From $29');
  await expect(offer.getByRole('link', { name: 'Get started', exact: true })).toHaveAttribute(
    'href',
    /^https:\/\/app\.clearthedocket\.com$/,
  );
  await expect(offer.getByRole('link', { name: 'Contact us', exact: true })).toHaveAttribute(
    'href',
    'mailto:support@clearthedocket.com?subject=Docket%20for%20Teams',
  );
}

/** Check that a capture shows two loaded, described images in the current appearance. */
async function expectCaptureImages(capture: Locator, appearance: 'light' | 'dark') {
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
}

/** Measure a capture's scene, its neighbouring copy and each composed product view. */
async function measureScene(capture: Locator) {
  return capture.evaluate((element) => {
    const rect = (e: Element) => {
      const r = e.getBoundingClientRect();
      return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const kinds = { 'plan-capture': 'plan', 'portfolio-capture': 'portfolio' } as const;
    const kindClass = Object.keys(kinds).find((name) => element.classList.contains(name));
    const view = (picture: HTMLPictureElement) => {
      const image = picture.querySelector('img');
      if (!image) throw new Error('Expected capture picture to contain an img element');
      const r = rect(image);
      const frame = rect(picture);
      const style = getComputedStyle(picture);
      return {
        ...frame,
        imageBottom: r.bottom,
        radius: Number.parseFloat(style.borderRadius),
        overflow: style.overflow,
        nativeRatio: Math.abs(r.width / r.height - image.naturalWidth / image.naturalHeight),
        bottomSpace: frame.bottom - r.bottom,
        fillsWidth: r.width === frame.width,
      };
    };
    const heading = element.parentElement?.querySelector('.chapter-heading');
    if (!heading) throw new Error('Expected capture parent to contain .chapter-heading');
    return {
      kind: kindClass ? kinds[kindClass as keyof typeof kinds] : ('task' as const),
      field: rect(element),
      background: getComputedStyle(element).backgroundColor,
      copy: rect(heading),
      views: [...element.querySelectorAll('picture')].map(view),
    };
  });
}

type Scene = Awaited<ReturnType<typeof measureScene>>;

/** Check that every view keeps its native shape and stays inside the scene's insets. */
function expectViewsInsideScene(scene: Scene, width: number) {
  const [main] = scene.views;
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
}

/** Check that related views overlap and that the scene sits where its copy expects it. */
function expectSceneComposition(scene: Scene, width: number) {
  const [main, detail] = scene.views;
  // Related UI stays grouped through a visible material overlap.
  expect(Math.min(main.right, detail.right) - Math.max(main.x, detail.x)).toBeGreaterThan(0);
  expect(Math.min(main.bottom, detail.bottom) - Math.max(main.y, detail.y)).toBeGreaterThan(0);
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

for (const appearance of ['light', 'dark'] as const) {
  test(`Docket composes related native UI and explains the offer in ${appearance}`, async ({
    page,
  }) => {
    for (const width of [360, 572, 768, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: appearance });
      await page.goto('http://127.0.0.1:4174/');
      await expectOffer(page);
      for (const capture of await page.locator('.app-capture').all()) {
        await capture.scrollIntoViewIfNeeded();
        await expectCaptureImages(capture, appearance);
        const scene = await measureScene(capture);
        expect(scene.background).not.toBe('rgba(0, 0, 0, 0)');
        expectViewsInsideScene(scene, width);
        expectSceneComposition(scene, width);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
        false,
      );
    }
  });
}
