import '@testing-library/jest-dom/vitest';

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  SURFACE_TONES,
  Surface,
  surfaceElevation,
  surfaceToneColor,
  surfaceToneVariable,
} from '../../src/primitives/surface';

describe('Surface', () => {
  it('renders every named resting role with its semantic token and default geometry', () => {
    for (const tone of SURFACE_TONES) {
      const { unmount } = render(
        <Surface data-testid="surface" tone={tone}>
          content
        </Surface>,
      );
      const surface = screen.getByTestId('surface');
      expect(surface).toHaveAttribute('data-surface-tone', tone);
      expect(surface).toHaveClass(surfaceToneColor(tone), 'rounded-xl');
      unmount();
    }
  });

  it('supports semantic landmarks and only adds the requested inset', () => {
    render(
      <Surface as="main" pad="roomy" data-testid="main-surface" tone="page">
        content
      </Surface>,
    );
    const surface = screen.getByTestId('main-surface');
    expect(surface.tagName).toBe('MAIN');
    expect(surface).toHaveClass('p-4');
    expect(surfaceToneVariable('page')).toBe('--surface');
  });

  it('offers the expressive region shape without changing the default shape', () => {
    render(
      <>
        <Surface shape="extra-large" data-testid="expressive" />
        <Surface data-testid="ordinary" />
      </>,
    );
    expect(screen.getByTestId('expressive')).toHaveClass('rounded-corner-xl');
    expect(screen.getByTestId('ordinary')).toHaveClass('rounded-xl');
  });

  it('names the default card role in the rendered output', () => {
    render(<Surface data-testid="default-surface">content</Surface>);
    expect(screen.getByTestId('default-surface')).toHaveAttribute('data-surface-tone', 'card');
  });

  it('casts no shadow unless it names an elevation role', () => {
    render(
      <>
        <Surface data-testid="resting" />
        <Surface elevation="floating" tone="floating" data-testid="chrome" />
      </>,
    );
    expect(screen.getByTestId('resting').className).not.toMatch(/shadow/);
    expect(screen.getByTestId('chrome')).toHaveClass('shadow-level2');
    expect(surfaceElevation('raised')).toBe('shadow-level1 hover:shadow-level2');
    expect(surfaceElevation('lifted')).toBe('shadow-level3');
    expect(surfaceElevation('flat')).toBe('');
  });
});
