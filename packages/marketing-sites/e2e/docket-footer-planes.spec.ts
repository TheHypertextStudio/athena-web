import { test, expect, type Locator, type Page } from '@playwright/test';

type Box = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>;

const FOOTER_VIEWPORTS = [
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
] as const;

/** Read a footer part's frame, failing when the part is missing or hidden. */
async function box(footer: Locator, selector: string, nth = 0): Promise<Box> {
  const bounds = await footer.locator(selector).nth(nth).boundingBox();
  if (!bounds) throw new Error(`The footer must show ${selector}`);
  return bounds;
}

/** Measure the frames that make up one visible footer composition. */
async function footerFrames(footer: Locator) {
  const bounds = await footer.boundingBox();
  if (!bounds) throw new Error('The footer must be visible');
  return {
    bounds,
    rear: await box(footer, '.layer-back'),
    front: await box(footer, '.layer-front'),
    word: await box(footer, '.constructed-word'),
    invitation: await box(footer, '.footer-invitation'),
    directory: await box(footer, '.footer-directory'),
    title: await box(footer, '.footer-invitation h2'),
    subtitle: await box(footer, '.footer-invitation p'),
    action: await box(footer, '.footer-invitation .button'),
    firstGroup: await box(footer, '.footer-directory nav', 0),
    nextGroup: await box(footer, '.footer-directory nav', 2),
  };
}

type Frames = Awaited<ReturnType<typeof footerFrames>>;

/** Check the invitation's copy rhythm and the directory's grouping against the wordmark. */
function expectInvitationRhythm(frames: Frames) {
  const { title, subtitle, action, word, invitation, firstGroup, nextGroup } = frames;
  const copyGap = subtitle.y - title.y - title.height;
  const actionGap = action.y - subtitle.y - subtitle.height;
  expect(copyGap).toBeGreaterThanOrEqual(0);
  expect(actionGap).toBeGreaterThan(copyGap);
  expect(word.x).toBeCloseTo(invitation.x, 1);
  const groupGap = nextGroup.y - firstGroup.y - firstGroup.height;
  expect(groupGap).toBeLessThanOrEqual(72);
  expect(groupGap).toBeLessThanOrEqual(invitation.y - word.y - word.height);
}

/** Check the wordmark clearance and footer height for one viewport, returning the clearance. */
function expectViewportFit(frames: Frames, width: number, height: number): number {
  const clearance = frames.word.y - frames.rear.y;
  expect(clearance).toBeGreaterThanOrEqual(width > 1100 ? 72 : 48);
  // The proportional cap follows the layout's whole-cell rounding.
  expect(clearance).toBeLessThanOrEqual(Math.ceil((height * 0.3) / 24) * 24);
  expect(clearance % 24).toBeCloseTo(0, 1);
  if (width <= 700 && height < 844) {
    // Readable targets take precedence over squeezing a short phone into one screen.
    expect(frames.bounds.height).toBeGreaterThanOrEqual(height);
    expect(frames.bounds.height).toBeLessThanOrEqual(height + 48);
  } else expect(frames.bounds.height).toBeCloseTo(height, 1);
  return clearance;
}

/** Check the side-by-side desktop footer. */
async function expectWideFooter(footer: Locator, frames: Frames) {
  const { rear, front, directory, invitation } = frames;
  expect(rear.x + rear.width - front.x).toBeCloseTo(48, 1);
  expect(directory.x).toBeGreaterThan(invitation.x + invitation.width);
  const mainColumns = await footer.evaluate(
    (e) => getComputedStyle(e).gridTemplateColumns.split(' ').length,
  );
  expect(mainColumns).toBe(2);
}

/** Check the stacked phone and tablet footer, including tall-phone directory targets. */
async function expectStackedFooter(footer: Locator, frames: Frames, width: number, height: number) {
  const { rear, front, word, invitation, bounds, directory } = frames;
  const invitationGap = invitation.y - word.y - word.height;
  expect(invitationGap).toBeGreaterThanOrEqual(24);
  expect(rear.y + rear.height - front.y).toBeCloseTo(48, 1);
  expect(front.y - invitation.y - invitation.height).toBeGreaterThan(invitationGap);
  if (height < 1100 || width > 700) return;
  expect(front.y - bounds.y).toBeLessThanOrEqual(height * 0.56);
  expect(directory.height).toBeGreaterThanOrEqual(height * 0.34);
  const link = footer.locator('.footer-directory a').first();
  expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(36);
  await expect(link).toHaveCSS('font-size', '16px');
}

/** Check the footer's fixed content and its keyboard path to the Studio credit. */
async function expectFooterContent(page: Page, footer: Locator) {
  const columns = await footer
    .locator('.footer-directory')
    .evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length);
  expect(columns).toBe(2);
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
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`Docket fills the viewport with responsive planes and a two-column directory in ${colorScheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const clearances = new Map<string, number>();
    for (const [width, height] of FOOTER_VIEWPORTS) {
      await page.setViewportSize({ width, height });
      await page.goto('http://127.0.0.1:4174/#footer');
      await page.evaluate(() => document.fonts.ready);
      const footer = page.locator('.page-footer');
      const frames = await footerFrames(footer);
      expectInvitationRhythm(frames);
      clearances.set(`${width}x${height}`, expectViewportFit(frames, width, height));
      if (width > 1100) await expectWideFooter(footer, frames);
      else await expectStackedFooter(footer, frames, width, height);
      await expectFooterContent(page, footer);
      await footer.screenshot({
        path: `../../.scratch/hosted-sites/docket-footer-${colorScheme}-${width}x${height}.png`,
      });
    }
    expect(clearances.get('1440x720')).toBeLessThan(clearances.get('1440x900')!);
    expect(clearances.get('1440x900')).toBeLessThan(clearances.get('1440x1200')!);
    expect(clearances.get('820x900')).not.toEqual(clearances.get('1440x900'));
  });
}
