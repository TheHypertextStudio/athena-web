import '@testing-library/jest-dom/vitest';

import { resolve } from 'node:path';

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { readCssWithImports } from './read-css-with-imports';

import { TYPE_TOKENS, Text, typeClass } from '../../src/primitives/text';

const GLOBALS_CSS = readCssWithImports(
  resolve(import.meta.dirname, '../../src/styles/globals.css'),
);

describe('type scale', () => {
  it('exposes the fifteen MD3 baseline roles and their fifteen emphasized pairs', () => {
    expect(TYPE_TOKENS).toHaveLength(30);
    const baseline = TYPE_TOKENS.filter((token) => !token.endsWith('-emphasized'));
    expect(baseline).toHaveLength(15);
    for (const token of baseline) {
      expect(TYPE_TOKENS).toContain(`${token}-emphasized`);
    }
    for (const token of TYPE_TOKENS) {
      expect(typeClass(token)).toBe(`text-${token}`);
    }
  });

  it('makes each emphasized role the same size, one weight step heavier', () => {
    const value = (name: string): string =>
      new RegExp(`${name}: ([^;]+);`).exec(GLOBALS_CSS)?.[1] ?? '';
    for (const token of TYPE_TOKENS.filter((role) => !role.endsWith('-emphasized'))) {
      const emphasized = `--text-${token}-emphasized`;
      expect(value(emphasized), token).toBe(value(`--text-${token}`));
      expect(value(`${emphasized}--line-height`), token).toBe(
        value(`--text-${token}--line-height`),
      );
      expect(Number(value(`${emphasized}--font-weight`)), token).toBe(
        Number(value(`--text-${token}--font-weight`)) + 100,
      );
    }
  });

  it("removes Tailwind's stock type scale so the MD3 roles are the only type utilities", () => {
    for (const namespace of ['--text-*', '--leading-*', '--tracking-*', '--font-weight-*']) {
      expect(GLOBALS_CSS, namespace).toContain(`${namespace}: initial;`);
    }
  });

  it('declares every role as a --text-* theme token in globals.css', () => {
    // A role the primitive offers but the stylesheet never defines renders at the inherited size —
    // silently, and only in the browser.
    for (const token of TYPE_TOKENS) {
      expect(GLOBALS_CSS, token).toContain(`--text-${token}:`);
      expect(GLOBALS_CSS, token).toContain(`--text-${token}--line-height:`);
      expect(GLOBALS_CSS, token).toContain(`--text-${token}--font-weight:`);
    }
  });

  it('renders one type class and one tone class, and nothing else', () => {
    render(
      <Text token="body-small" tone="muted" numeric truncate data-testid="t">
        3 hours ago
      </Text>,
    );
    const node = screen.getByTestId('t');
    expect(node).toHaveClass('text-body-small', 'text-on-surface-variant', 'tabular-nums');
    expect(node.className).not.toMatch(/\bfont-(?:medium|semibold|bold)\b/);
  });

  it('renders the requested element so the document outline is independent of the type role', () => {
    render(
      <Text as="h3" token="label-medium">
        Section
      </Text>,
    );
    expect(screen.getByRole('heading', { level: 3, name: 'Section' })).toBeInTheDocument();
  });
});
