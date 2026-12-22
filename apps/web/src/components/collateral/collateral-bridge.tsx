'use client';

import { useIsFetching, useIsMutating } from '@tanstack/react-query';
import { type JSX, useEffect } from 'react';

import { beat, getCollateralSession, pause, signalDone, signalReady } from '@/lib/collateral';

import { COLLATERAL_STORIES, type CollateralStep } from './collateral-stories';

/**
 * The story this page load already started. React development mode mounts effects twice, and a
 * second copy of the story would undo every toggle the first one made.
 */
let startedStory: string | null = null;

/** How long every request must stay idle before the page counts as settled. */
const SETTLE_MS = 1_200;

/** How long a story waits for the element its next step needs before it gives up. */
const STEP_TIMEOUT_MS = 15_000;

/** How a story step names the element it acts on. */
interface StepTarget {
  readonly text?: string;
  readonly label?: string;
  readonly selector?: string;
}

function findTarget(step: StepTarget): HTMLElement | null {
  if (step.selector) return document.querySelector<HTMLElement>(step.selector);
  if (step.label) {
    return document.querySelector<HTMLElement>(`[aria-label="${CSS.escape(step.label)}"]`);
  }
  if (step.text) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    let match: HTMLElement | null = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node as HTMLElement;
      if (element.childElementCount === 0 && element.textContent.trim() === step.text) {
        match = element;
        break;
      }
    }
    return match;
  }
  return null;
}

/** What a failed step was looking for, for the error the capture driver reports. */
function describeStep(step: StepTarget & CollateralStep): string {
  return step.label ?? step.text ?? step.selector ?? step.do;
}

async function waitForTarget(step: StepTarget & CollateralStep): Promise<HTMLElement> {
  const deadline = performance.now() + STEP_TIMEOUT_MS;
  for (;;) {
    const found = findTarget(step);
    if (found && found.getClientRects().length > 0) return found;
    if (performance.now() > deadline) {
      throw new Error(`Story step never found ${describeStep(step)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function runStep(step: CollateralStep): Promise<void> {
  switch (step.do) {
    case 'wait':
      await waitForTarget(step);
      return;
    case 'pause':
      await pause(step.seconds);
      return;
    case 'beat':
      beat(step.id);
      return;
    case 'click': {
      const target = await waitForTarget(step);
      const clickable =
        target.closest<HTMLElement>('a,button,[role="button"],[role="link"]') ?? target;
      clickable.click();
      return;
    }
    case 'reveal': {
      const target = await waitForTarget(step);
      target.scrollIntoView({ behavior: 'smooth', block: step.block ?? 'center' });
      return;
    }
  }
}

/**
 * Plays a matrix story in the running app, then tells the capture driver it is done.
 *
 * @remarks
 * Each step acts on the real page the way a person would, through ordinary DOM clicks, so the
 * recording shows Docket's own transitions and data rather than a reconstruction. A story signals
 * `ready` only after its first step has resolved, which is its opening `wait` for the page's own
 * content, so the capture driver can trim the recording to start there rather than on the loading
 * shell.
 */
async function playStory(id: string): Promise<void> {
  const story = COLLATERAL_STORIES[id];
  if (!story) {
    signalDone('error', `Docket has no collateral story named ${id}`);
    return;
  }
  let finishedSteps = 0;
  try {
    for (const step of story) {
      await runStep(step);
      finishedSteps += 1;
      if (finishedSteps === 1) signalReady();
    }
    signalDone('ok');
  } catch (error) {
    console.error(error);
    signalDone(
      'error',
      `Story ${id} stopped at step ${finishedSteps + 1} of ${story.length}. The browser console has the cause.`,
    );
  }
}

/**
 * Connects Docket to a release collateral capture.
 *
 * @remarks
 * Renders nothing and does nothing in a normal browser. Under the collateral tool it hides
 * scrollbars (which headless Chromium paints over captures), marks the page ready, and plays the
 * requested motion story. Data comes from the account the demo seed populated, through the same
 * API every person uses.
 */
export function CollateralBridge(): JSX.Element | null {
  return getCollateralSession() ? <ActiveCollateralBridge /> : null;
}

/** Drives one capture. Split out so a normal page never subscribes to every query's status. */
function ActiveCollateralBridge(): null {
  const requests = useIsFetching() + useIsMutating();
  // Stills and flows wait for `html[data-collateral-settled]`, so a capture never catches a rail or an
  // activity list that is still loading after the page's own content appeared.
  useEffect(() => {
    const root = document.documentElement;
    if (requests > 0) {
      delete root.dataset['collateralSettled'];
      return;
    }
    const timer = window.setTimeout(() => {
      root.dataset['collateralSettled'] = '';
    }, SETTLE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [requests]);
  useEffect(() => {
    const session = getCollateralSession();
    if (!session) return;
    document.documentElement.dataset['collateral'] = session.story ?? session.moment ?? '';
    // A still is ready once it mounts (its capture waits for the settled flag); a story is
    // ready once its opening step resolves, inside `playStory`.
    if (!session.story) signalReady();
    if (session.story && startedStory === null) {
      startedStory = session.story;
      void playStory(session.story);
    }
  }, []);
  return null;
}
