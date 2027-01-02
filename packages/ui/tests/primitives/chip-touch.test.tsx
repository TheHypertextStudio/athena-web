import '@testing-library/jest-dom/vitest';

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { Chip } from '../../src/primitives/chip';

describe('Chip on a touch screen', () => {
  it('gives a removable chip one touch target per button and none over both', () => {
    const { container } = render(
      <Chip icon={<svg />} onRemove={vi.fn()} removeLabel="Remove Alex Kim">
        Alex Kim
      </Chip>,
    );

    expect(container.querySelector('[data-chip-variant]')).not.toHaveClass('touch-target');
    expect(screen.getByRole('button', { name: 'Alex Kim' })).toHaveClass('touch-target');
    expect(screen.getByRole('button', { name: 'Remove Alex Kim' })).toHaveClass('touch-target');
  });
});
