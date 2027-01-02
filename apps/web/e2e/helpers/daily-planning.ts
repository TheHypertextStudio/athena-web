/** Authenticated daily-planning fixtures and browser actions. */
import { addDays, instantAt } from '@docket/planning/zoned-time';
import type { DailyPlanSnapshot } from '@docket/planning/daily-plan-flow';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { signUpAndOnboard } from './app';
import { expect } from './fixtures';
import { apiJson } from './net';
import { planningTimezone } from './planning-timezone';

/** Selected work and local dates returned by authenticated fixture setup. */
export interface PlanningContext {
  orgId: string;
  timezone: string;
  date: string;
  taskIds: string[];
  itemIds: string[];
}

export { planningTimezone } from './planning-timezone';

/** A snapshot wrapper stored on an accepted daily plan. */
interface AcceptedPlanSnapshot {
  snapshot: DailyPlanSnapshot;
}

/** Accepted plan state returned by the daily-planning API. */
interface AcceptedDayRead {
  original: AcceptedPlanSnapshot;
  current: AcceptedPlanSnapshot;
  history: unknown[];
}

/** Actual recorded minutes for one task (or unlinked time) in a day read. */
interface DayReadActualEntry {
  taskId: string | null;
  recordedMinutes: number;
}

/** Saved planning state observed through the authenticated API. */
export interface DayRead {
  revision: number;
  draft: DailyPlanSnapshot | null;
  accepted: AcceptedDayRead | null;
  actual: DayReadActualEntry[];
}
/** Every weekday, so a fixture has work hours on whatever day the suite runs. */
const FIXTURE_WEEK = [0, 1, 2, 3, 4, 5, 6];
const FIXTURE_HOURS = { startMinute: 9 * 60, endMinute: 17 * 60 };

/** The planner's current step, which names the stage while the date titles the page. */
export function planningStep(page: Page, name: string | RegExp): Locator {
  return page.locator('[aria-current="step"]').and(page.getByRole('button', { name, exact: true }));
}

/**
 * Onboard a person who works 9 to 5 every day in the fixture's timezone.
 *
 * @remarks
 * Onboarding saves the browser's timezone and a Monday to Friday week. A schedule version cannot be
 * replaced on the day it starts, so the fixture changes what onboarding submits instead of editing
 * the saved version afterwards. The browser keeps its own timezone, which these journeys need to
 * show that planning follows the saved one.
 */
async function onboardEveryDayWorker(
  page: Page,
  label: string,
  timezone: string,
): Promise<{ orgId: string }> {
  const schedulePath = '**/v1/me/work-location/schedule';
  await page.route(schedulePath, async (route) => {
    if (route.request().method() !== 'PUT') {
      await route.continue();
      return;
    }
    const today = new Date().toLocaleDateString('en-CA', { timeZone: timezone });
    await route.continue({
      postData: JSON.stringify({
        anchorDate: '2026-01-04',
        timezone,
        effectiveFrom: addDays(today, -1),
        effectiveUntil: null,
        cycleDays: FIXTURE_WEEK.map(() => ({
          segments: [
            {
              startMinute: FIXTURE_HOURS.startMinute,
              durationMinutes: FIXTURE_HOURS.endMinute - FIXTURE_HOURS.startMinute,
              location: { type: 'undecided' },
            },
          ],
        })),
      }),
    });
  });
  const { orgId } = await signUpAndOnboard(page, label);
  await page.unroute(schedulePath);
  await apiJson(page, '/v1/hub/preferences', { method: 'PATCH', body: { timezone } });
  await apiJson(page, '/v1/schedule-week/preferences', {
    method: 'PUT',
    body: {
      timezone,
      windows: FIXTURE_WEEK.map((weekday) => ({
        weekday,
        ...FIXTURE_HOURS,
        kind: 'desk',
        label: null,
      })),
    },
  });
  return { orgId };
}

/** Create an authenticated day with explicitly selected tasks. */
export async function setupPlan(
  page: Page,
  label: string,
  titles: readonly string[],
  offset = 0,
  timezone = planningTimezone(),
): Promise<PlanningContext> {
  const { orgId } = await onboardEveryDayWorker(page, label, timezone);
  const date = addDays(new Date().toLocaleDateString('en-CA', { timeZone: timezone }), offset);
  const teams = await apiJson<{ items: { id: string }[] }>(page, `/v1/orgs/${orgId}/teams`);
  const taskIds: string[] = [];
  const itemIds: string[] = [];
  for (const title of titles) {
    const task = await apiJson<{ id: string }>(page, `/v1/orgs/${orgId}/tasks`, {
      method: 'POST',
      body: { title, teamId: teams.items[0]?.id },
    });
    const item = await apiJson<{ id: string }>(page, '/v1/daily-plan', {
      method: 'POST',
      body: { refOrganizationId: orgId, refTaskId: task.id, date },
    });
    taskIds.push(task.id);
    itemIds.push(item.id);
  }
  return { orgId, timezone, date, taskIds, itemIds };
}
/** Build accepted-intent fixtures using exact local session times. */
export function snapshot(
  context: Awaited<ReturnType<typeof setupPlan>>,
  minutes: readonly number[],
  sessions: DailyPlanSnapshot['sessions'],
): DailyPlanSnapshot {
  return {
    date: context.date,
    mainTaskId: null,
    finishAt: instantAt(context.date, 17 * 60, context.timezone).toISOString(),
    tasks: context.taskIds.map((taskId, sort) => ({
      taskId,
      organizationId: context.orgId,
      plannedMinutes: minutes[sort] ?? 45,
      sort,
    })),
    sessions,
  };
}
/** Save fixtures through revision-guarded production persistence. */
export async function saveDraft(
  page: Page,
  draft: DailyPlanSnapshot,
  resumeStep = 'plan_today',
): Promise<void> {
  const day = await apiJson<DayRead>(page, `/v1/daily-plan/day/${draft.date}`);
  await apiJson(page, `/v1/daily-plan/day/${draft.date}/draft`, {
    method: 'PUT',
    body: { draft, resumeStep, expectedRevision: day.revision },
  });
}
/** Switch the focused phone view; wide layouts keep both panels visible. */
export async function showPlanningPanel(page: Page, name: 'Work' | 'Agenda'): Promise<void> {
  const button = page.getByRole('button', { name, exact: true });
  if ((page.viewportSize()?.width ?? 1440) >= 1024) return;
  // The switch is in the page's first HTML, so a tap can land before the page responds to it.
  await expect(async () => {
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true', { timeout: 500 });
  }).toPass();
}

/** Open and apply the initial proposed schedule before editing. */
export async function openPlan(page: Page, date: string): Promise<void> {
  // A saved day shows before its first proposal returns, and the proposal may then offer changes.
  const proposed = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/v1/daily-plan/day/${date}/proposal`) &&
      response.request().method() === 'POST',
  );
  await page.goto(`/plan/day?date=${date}`, { waitUntil: 'domcontentloaded' });
  await (await proposed).finished();
  await expect(planningStep(page, /^Plan (today|tomorrow|day)$/)).toBeVisible();
  await showPlanningPanel(page, 'Agenda');
  await expect(page.getByRole('button', { name: 'Organize day', exact: true })).toBeEnabled();
  const apply = page.getByRole('button', { name: 'Apply schedule', exact: true });
  if (await apply.isVisible()) await apply.click();
}
/** Persist the visible draft and move to the shared review stage. */
export async function reviewPlan(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Review plan', exact: true }).last().click();
  await expect(planningStep(page, 'Review plan')).toBeVisible();
}
/** Drag through the same activation and drop targets used by a pointer. */
export async function dragTo(page: Page, source: Locator, target: Locator): Promise<void> {
  await source.scrollIntoViewIfNeeded();
  const from = await source.boundingBox();
  await target.scrollIntoViewIfNeeded();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error('The drag source and target must be visible.');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height - 4, { steps: 12 });
  await page.mouse.up();
}

/**
 * Verify what a finger can hit on the touch planning surface. A control may be drawn smaller than
 * its target, because `.touch-target` lays an invisible area over it.
 */
export async function assertPlanningTouchTarget(control: Locator): Promise<void> {
  // Menu entry transforms briefly shrink a valid hitbox during its opening frame.
  await expect
    .poll(async () => {
      const bounds = await control.boundingBox();
      const target = await control.evaluate((element) => {
        const { content, width, height } = getComputedStyle(element, '::after');
        if (!element.matches('.touch-target') || content === 'none') return { width: 0, height: 0 };
        return { width: Number.parseFloat(width), height: Number.parseFloat(height) };
      });
      return Math.min(
        Math.max(bounds?.width ?? 0, target.width),
        Math.max(bounds?.height ?? 0, target.height),
      );
    })
    .toBeGreaterThanOrEqual(40);
}

/** Verify keyboard focus reaches a control and paints a visible indicator. */
export async function assertPlanningKeyboardFocus(page: Page, control: Locator): Promise<void> {
  await control.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(control).toBeFocused();
  const focus = await control.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      visible: element.matches(':focus-visible'),
      outlineWidth: Number.parseFloat(style.outlineWidth),
      outlineStyle: style.outlineStyle,
      outlineColor: style.outlineColor,
      shadow: style.boxShadow,
    };
  });
  expect(focus.visible).toBe(true);
  expect(
    (focus.outlineWidth > 0 &&
      focus.outlineStyle !== 'none' &&
      focus.outlineColor !== 'rgba(0, 0, 0, 0)') ||
      focus.shadow !== 'none',
  ).toBe(true);
}

/** Verify rendered animation and transition times honor reduced motion. */
export async function assertPlanningReducedMotion(control: Locator): Promise<void> {
  const durations = await control.evaluate((element) => {
    const style = getComputedStyle(element);
    return [...style.transitionDuration.split(','), ...style.animationDuration.split(',')].map(
      (value) => Number.parseFloat(value),
    );
  });
  expect(Math.max(...durations)).toBeLessThanOrEqual(0.000011);
}

/** Edit work through measured touch controls, with keyboard focus and reduced-motion checks. */
export async function editPlanningTouchWork(
  page: Page,
  title: string,
  minutes: string,
): Promise<void> {
  await showPlanningPanel(page, 'Work');
  const actions = page.getByRole('button', { name: `Actions for ${title}`, exact: true });
  for (const control of [
    actions,
    page.getByRole('button', { name: `Drag ${title} to reorder or schedule` }),
    page.getByRole('textbox', { name: `Task title: ${title}` }),
    page.getByRole('spinbutton', { name: `Planned time for ${title}` }),
  ])
    await assertPlanningTouchTarget(control);
  await assertPlanningKeyboardFocus(page, actions);
  await assertPlanningReducedMotion(actions);
  await actions.tap();
  const move = page.getByRole('menuitem', { name: 'Move block', exact: true });
  await assertPlanningTouchTarget(move);
  for (const item of await page.getByRole('menuitem').all()) await assertPlanningTouchTarget(item);
  await move.tap();
  await expect(page.getByRole('dialog', { name: 'Edit block' })).toBeVisible();
  await page.getByRole('spinbutton', { name: `Duration for ${title}` }).fill(minutes);
  await assertPlanningReducedMotion(page.getByRole('dialog', { name: 'Edit block' }));
  const saveBlock = page.getByRole('button', { name: 'Save block', exact: true });
  await assertPlanningTouchTarget(saveBlock);
  await saveBlock.tap();
  await expect(page.getByRole('dialog', { name: 'Edit block' })).toBeHidden();
}

/** Confirm through the measured phone actions while leaving tracking idle. */
export async function confirmPlanningTouchPlan(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Review plan', exact: true }).last().tap();
  const confirm = page.getByRole('button', { name: 'Confirm plan', exact: true });
  await assertPlanningTouchTarget(confirm);
  await confirm.tap();
  await expect(page.getByRole('heading', { name: 'Your plan is set' })).toBeVisible();
  expect((await apiJson<{ record: unknown }>(page, '/v1/time/active')).record).toBeNull();
}

async function assertPlanningEvidenceStage(page: Page, stage: string): Promise<void> {
  const headings: Record<string, string> = {
    plan: 'Plan today',
    'agenda-panel': 'Plan today',
    'bounded-backlog': 'Plan today',
    review: 'Review plan',
    confirmation: 'Your plan is set',
    today: 'Today',
    yesterday: 'Review yesterday',
    revision: 'Plan updated',
    'plan-tomorrow': 'Plan tomorrow',
    'revision-preview': 'Review plan',
    'short-blocks-plan': 'Plan today',
    'short-blocks-review': 'Review plan',
    'short-blocks-today': 'Today',
  };
  const heading = headings[stage];
  if (!heading) throw new Error(`Unknown planning evidence stage: ${stage}`);
  const pathname = stage.endsWith('today') ? '/today' : '/plan/day';
  await expect.poll(() => new URL(page.url()).pathname).toBe(pathname);
  if (pathname === '/plan/day') {
    await expect(page.locator('[data-navigation-context="activity"]')).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Navigation' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Open navigation' })).toHaveCount(0);
  }
  const stageHeading = page.getByRole('heading', {
    name: heading,
    exact: true,
    includeHidden: true,
  });
  await expect(stageHeading.or(planningStep(page, heading))).toBeVisible();
  if (!stage.startsWith('short-blocks-')) {
    await page.locator('#main-content').evaluate((element) => {
      element.scrollTop = 0;
      window.scrollTo(0, 0);
    });
  }
}

/** Capture authenticated planning evidence at four viewport sizes in both themes. */
export async function captureDailyPlanningEvidence(
  page: Page,
  testInfo: TestInfo,
  stage: string,
  verifyFrame?: () => Promise<void>,
): Promise<void> {
  if (process.env['E2E_EVIDENCE'] !== '1') return;
  const originalViewport = page.viewportSize();
  const originalScheme = await page.evaluate(() =>
    window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  );
  try {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
      { width: 320, height: 844 },
      { width: 390, height: 600 },
    ]) {
      await page.setViewportSize(viewport);
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        await verifyFrame?.();
        await assertPlanningEvidenceStage(page, stage);
        await page.evaluate(() => document.fonts.ready);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
        await expect(page.locator('[data-toast-tone="critical"]:visible')).toHaveCount(0);
        await page.screenshot({
          path: testInfo.outputPath(
            `${stage}-${viewport.width}x${viewport.height}-${colorScheme}.png`,
          ),
          fullPage: true,
          animations: 'disabled',
        });
      }
    }
  } finally {
    if (originalViewport) await page.setViewportSize(originalViewport);
    await page.emulateMedia({ colorScheme: originalScheme });
  }
}

/** Wait for the responsive Agenda host and dismiss the phone overlay before desktop evidence. */
async function activeAgendaSurface(page: Page): Promise<Locator> {
  const sheet = page.getByRole('dialog', { name: 'Agenda', exact: true });
  if ((page.viewportSize()?.width ?? 0) >= 1280) {
    if (await sheet.isVisible()) await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    const aside = page.locator('#shell-aside');
    await expect(aside).toBeVisible();
    return aside;
  }
  if (!(await sheet.isVisible()))
    await page.getByRole('button', { name: 'Show Agenda', exact: true }).click();
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Verify proportional geometry and capture it through the shared evidence matrix. */
export async function captureShortBlockEvidence(
  page: Page,
  testInfo: TestInfo,
  stage: 'plan' | 'review' | 'today',
  itemId: string,
  height: string,
): Promise<void> {
  const verifyFrame = async (): Promise<void> => {
    const agenda = stage === 'today' ? await activeAgendaSurface(page) : page;
    const block = agenda.locator(`[data-schedule-item="${itemId}"]`);
    await expect(block).toHaveCSS('height', height);
    await block.scrollIntoViewIfNeeded();
  };
  await verifyFrame();
  await captureDailyPlanningEvidence(page, testInfo, `short-blocks-${stage}`, verifyFrame);
}
