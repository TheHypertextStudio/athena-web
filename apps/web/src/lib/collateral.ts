/**
 * Docket's side of the Hypertext Studio release collateral contract.
 *
 * @remarks
 * The studio's `collateral` tool opens Docket in headless Chromium with
 * `window.__HYPERTEXT_COLLATERAL__` describing the moment or story being captured, and exposes
 * `window.__HYPERTEXT_COLLATERAL_EMIT__` to receive `ready`, `beat` and `done` events. This module
 * reads that contract and nothing else: in a normal browser both globals are absent, so every
 * function here is inert. The contract is documented in product-standards'
 * `docs/collateral-sdk-contract.md`; it mirrors `@hypertext-studio/collateral`, which is not yet
 * published as a package Docket can install.
 */

/** The capture cell the collateral tool is rendering. */
export interface CollateralSession {
  /** The still moment being captured, when this is a still. */
  readonly moment?: string;
  /** The motion story being recorded, when this is a story. */
  readonly story?: string;
  /** The moment or story kind from the matrix, such as `core` or `home`. */
  readonly kind: string;
  /** `light`, `dark`, or an accessibility variant of either. */
  readonly appearance: string;
  /** The BCP 47 locale being captured. */
  readonly locale: string;
  /** The matrix form factor, such as `desktop` or `phone`. */
  readonly form_factor: string;
  /** Playback speed multiplier for story pauses; defaults to real time. */
  readonly pace?: number;
}

/** One event sent to the capture driver. */
type CollateralEvent =
  | { readonly event: 'ready' }
  | { readonly event: 'beat'; readonly id: string }
  | { readonly event: 'done'; readonly status: 'ok' | 'error'; readonly error?: string };

interface CollateralTimestamp {
  readonly ts: number;
}

interface CollateralGlobals {
  __HYPERTEXT_COLLATERAL__?: unknown;
  __HYPERTEXT_COLLATERAL_EMIT__?: (event: CollateralEvent & CollateralTimestamp) => void;
}

function globals(): CollateralGlobals {
  return globalThis as CollateralGlobals;
}

/**
 * Reads the capture cell, or `null` outside a collateral capture.
 *
 * @returns The session the collateral tool injected, or `null`.
 */
export function getCollateralSession(): CollateralSession | null {
  if (typeof window === 'undefined') return null;
  const raw = globals().__HYPERTEXT_COLLATERAL__;
  if (!raw || typeof raw !== 'object') return null;
  const session = raw as Partial<CollateralSession>;
  if (!session.moment && !session.story) return null;
  return session as CollateralSession;
}

function emit(event: CollateralEvent): void {
  const send = globals().__HYPERTEXT_COLLATERAL_EMIT__;
  if (typeof send === 'function') send({ ...event, ts: performance.now() / 1000 });
}

/** Tells the driver the demo state is on screen. */
export function signalReady(): void {
  emit({ event: 'ready' });
}

/**
 * Marks a named story beat so the tool extracts a keyframe at this instant.
 *
 * @param id - The beat slug, named for what the person just did.
 */
export function beat(id: string): void {
  emit({ event: 'beat', id });
}

/**
 * Ends the story recording.
 *
 * @param status - `ok`, or `error` to abort the capture.
 * @param error - Why the story could not finish, when `status` is `error`.
 */
export function signalDone(status: 'ok' | 'error' = 'ok', error?: string): void {
  emit(error ? { event: 'done', status, error } : { event: 'done', status });
}

/**
 * Waits in story time.
 *
 * @param seconds - How long a person would linger, at real-time pace.
 */
export async function pause(seconds: number): Promise<void> {
  const pace = Math.max(0.1, getCollateralSession()?.pace ?? 1);
  await new Promise((resolve) => setTimeout(resolve, (seconds * 1000) / pace));
}

/** A page region a release capture shows on its own. Each id marks exactly one element on its page. */
export type CollateralPart =
  | 'acceptance-criteria'
  | 'task-header'
  | 'plan-spine'
  | 'today-plan-list'
  | 'portfolio-bars'
  | 'agent-activity';

/** The attribute the collateral tool finds each matrix part by. */
export const COLLATERAL_PART_ATTRIBUTE = 'data-collateral-part';
