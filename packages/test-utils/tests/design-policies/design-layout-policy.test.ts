/**
 * Proves the layout, motion and stylesheet rules fire, and that they spare what is legal.
 *
 * @remarks
 * The ratchet that holds the repository to these rules lives in `design-token-policy.test.ts`,
 * which scans every enforced root once and compares the result with `design-token-debt.json`.
 * This file is the other half of that contract: each rule is run against an inline fixture that
 * holds the values it exists to catch beside the near-misses it must leave alone. A gate that only
 * asserts "nothing new was found" passes just as well when its patterns match nothing.
 *
 * @see `design-layout-scan.ts` for the rules and the reasons behind each.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  DESIGN_LAYOUT_RULES,
  scanDesignLayout,
  scanDesignStylesheet,
  SPACING_STEPS,
  TOKEN_DEFINITION_STYLESHEETS,
} from './design-layout-scan';
import { type DesignTokenRule, type DesignTokenViolation } from './design-token-scan';
import { WORKSPACE_ROOT } from '../workspace';

const APP_FILE = resolve(WORKSPACE_ROOT, 'apps/web/src/fixture.tsx');
const DESIGN_SYSTEM_FILE = resolve(WORKSPACE_ROOT, 'packages/ui/src/components/fixture.tsx');
const APP_STYLESHEET = resolve(WORKSPACE_ROOT, 'apps/web/src/app/fixture.css');

/** The offending values one rule reported, in source order. */
function valuesFor(violations: readonly DesignTokenViolation[], rule: DesignTokenRule): string[] {
  return violations.filter((violation) => violation.rule === rule).map(({ value }) => value);
}

describe('design layout policy', () => {
  it('holds padding, margin and gap to the eight spacing steps', () => {
    const violations = scanDesignLayout(
      APP_FILE,
      `
        const offScale = 'p-5 gap-2.5 sm:mt-10 -mx-px space-y-7 gap-x-5';
        const bracketed = 'pb-[max(0.75rem,env(safe-area-inset-bottom))] ps-[52px]';

        const onScale = 'p-0 px-0.5 py-1 gap-1.5 m-2 mt-3 -mx-4 gap-x-6 space-y-8 mx-auto';
        // A token reference, a bare safe-area inset and a proportion choose no distance. The
        // scroll utilities only share a prefix with margin and padding.
        const noLength = 'px-(--control-px) pt-[env(safe-area-inset-top)] pl-[5%] scroll-mt-5';
      `,
    );

    expect(valuesFor(violations, 'off-scale-spacing')).toEqual([
      'p-5',
      'gap-2.5',
      'mt-10',
      '-mx-px',
      'space-y-7',
      'gap-x-5',
      'pb-[max(0.75rem,env(safe-area-inset-bottom))]',
      'ps-[52px]',
    ]);
    // The steps are the approved scale: 0, 2, 4, 6, 8, 12, 16, 24 and 32px at 4px per unit.
    expect(SPACING_STEPS.map((step) => Number(step) * 4)).toEqual([0, 2, 4, 6, 8, 12, 16, 24, 32]);
  });

  it('refuses a touch size that a screen sets for itself', () => {
    const violations = scanDesignLayout(
      APP_FILE,
      `
        const pointer = 'coarse:min-h-10 pointer-coarse:size-10 coarse:sm:h-auto fine:w-8';
        const floors = 'min-h-10 min-h-11 max-sm:min-w-10 [&_button]:min-h-12';

        // A height with no pointer variant, a floor that is not a tap size, and the flex idiom.
        const legal = 'h-8 sm:h-9 min-h-0 min-h-8 min-w-0 max-sm:w-full';
      `,
    );

    expect(valuesFor(violations, 'hand-rolled-touch-size')).toEqual([
      'coarse:min-h-10',
      'pointer-coarse:size-10',
      'coarse:sm:h-auto',
      'fine:w-8',
      'min-h-10',
      'min-h-11',
      'min-w-10',
      'min-h-12',
    ]);
  });

  it('refuses a bracketed length and allows a proportion or a token', () => {
    const violations = scanDesignLayout(
      APP_FILE,
      `
        const lengths = 'w-[37rem] max-h-[420px] top-[3.25rem] grid-cols-[12rem_1fr]';
        const mixed = 'max-w-[min(32rem,calc(100vw-2rem))] size-[0.85em] max-w-[75ch]';

        const proportions = 'w-[92%] h-[60dvh] grid-cols-[1fr_auto] grid-cols-[minmax(0,1fr)_auto]';
        const tokens =
          'w-[var(--radix-popover-trigger-width)] max-h-(--available-height) ' +
          'top-[calc(var(--detail-header-height,0px))]';
      `,
    );

    expect(valuesFor(violations, 'arbitrary-length')).toEqual([
      'w-[37rem]',
      'max-h-[420px]',
      'top-[3.25rem]',
      'grid-cols-[12rem_1fr]',
      'max-w-[min(32rem,calc(100vw-2rem))]',
      'size-[0.85em]',
      'max-w-[75ch]',
    ]);
  });

  it('holds motion to the duration and curve tokens', () => {
    const violations = scanDesignLayout(
      APP_FILE,
      `
        const stock = 'duration-200 delay-150 ease-in';
        const bracketed = 'duration-[120ms] ease-[cubic-bezier(0.2,0,0,1)]';
        const inScript = { transition: 'opacity 0.2s cubic-bezier(0.2, 0, 0, 1)' };

        // The theme redefines ease-out and ease-in-out as the product curves.
        const legal =
          'duration-(--dur-base) duration-[var(--dur-fast)] delay-(--dur-fast) ' +
          'ease-out ease-in-out ease-linear transition-colors';
      `,
    );

    expect(valuesFor(violations, 'raw-motion-value')).toEqual([
      'duration-200',
      'delay-150',
      'ease-in',
      'duration-[120ms]',
      'ease-[cubic-bezier(0.2,0,0,1)]',
      'cubic-bezier(',
    ]);
  });

  it('refuses a stock z-index at or above the first named layer', () => {
    const violations = scanDesignLayout(
      APP_FILE,
      `
        const competing = 'z-20 sm:z-30 z-40 !z-50 z-100';
        // Ordinals inside one surface, a layer behind its own surface, and the named layers.
        const legal = 'z-0 z-1 z-10 -z-10 -z-20 z-(--z-dialog) z-auto';
      `,
    );

    expect(valuesFor(violations, 'untokened-z-layer')).toEqual([
      'z-20',
      'z-30',
      'z-40',
      'z-50',
      'z-100',
    ]);
  });

  it('refuses a literal length in an inline style and allows a computed one', () => {
    const violations = scanDesignLayout(
      APP_FILE,
      `
        const ROW_HEIGHT = 32;
        export function Fixture({ offset, percent }: FixtureProps) {
          return (
            <>
              <div style={{ width: 320, top: -4, fontSize: '13px', 'marginLeft': 12 }} />
              <div style={{ height: ROW_HEIGHT, top: offset, width: \`\${percent}%\` }} />
              <div style={{ left: 0, padding: '0px', opacity: 0.4, lineHeight: 1, flex: 1 }} />
              <svg style={{ strokeWidth: 2 }} />
            </>
          );
        }
      `,
    );

    expect(valuesFor(violations, 'inline-style-literal')).toEqual([
      'width: 320',
      'top: -4',
      "fontSize: '13px'",
      'marginLeft: 12',
    ]);
  });

  it('reads a stylesheet declaration by declaration', () => {
    const violations = scanDesignStylesheet(
      APP_STYLESHEET,
      [
        '/* A comment naming #7a5cff and 200ms is not a value. */',
        '#fade:hover,',
        '.panel a:focus-visible {',
        '  color: #7a5cff;',
        '  background: oklch(0.7 0.1 250 / 40%);',
        '  border-color: var(--outline-variant);',
        '  animation: enter 320ms cubic-bezier(0.2, 0.8, 0.2, 1) both;',
        '  transition: opacity 900ms ease-out;',
        '  transition-duration: var(--dur-base);',
        '  transition-timing-function: var(--ease-out);',
        '  animation-delay: 0s;',
        '  z-index: 40;',
        '  font-size: 0.8125rem;',
        '}',
        '@media (min-width: 40rem) and (prefers-reduced-motion: reduce) {',
        '  .panel { animation-duration: 0.01ms !important; z-index: 1; font-size: inherit; }',
        '}',
      ].join('\n'),
    );

    expect(violations.map(({ line, rule, value }) => `${String(line)} ${rule} ${value}`)).toEqual([
      '4 hardcoded-color #7a5cff',
      '5 hardcoded-color oklch(',
      '7 raw-motion-value 320ms',
      '7 raw-motion-value cubic-bezier(',
      '8 raw-motion-value 900ms',
      '8 raw-motion-value ease-out',
      '12 untokened-z-layer z-index: 40',
      '13 raw-type-utility font-size: 0.8125rem',
    ]);
  });

  it('exempts the stylesheets that define the tokens, and only those', () => {
    const declaration = '.x { color: #7a5cff; transition-duration: 200ms; }';

    for (const file of TOKEN_DEFINITION_STYLESHEETS) {
      expect(scanDesignStylesheet(resolve(WORKSPACE_ROOT, file), declaration), file).toEqual([]);
      // A stale entry is how an exemption outlives the file it was written for.
      expect(() => readFileSync(resolve(WORKSPACE_ROOT, file), 'utf8'), file).not.toThrow();
    }
    expect(scanDesignStylesheet(APP_STYLESHEET, declaration)).toHaveLength(2);
  });

  it('runs five rules on the product apps only, and the inline style rule everywhere', () => {
    const fixture = `
      const classes = 'p-5 min-h-10 w-[37rem] duration-200 z-50';
      export const Fixture = () => <div style={{ width: 320 }} />;
    `;

    // Every layout rule fires on this fixture, so none can rot into a pattern that matches nothing.
    expect(new Set(scanDesignLayout(APP_FILE, fixture).map(({ rule }) => rule))).toEqual(
      new Set(DESIGN_LAYOUT_RULES),
    );
    // The scope is temporary and stated in RULE_ROOTS. This assertion is what has to change, in
    // the same commit, when a rule reaches the design system.
    expect(scanDesignLayout(DESIGN_SYSTEM_FILE, fixture).map(({ rule }) => rule)).toEqual([
      'inline-style-literal',
    ]);
  });
});
