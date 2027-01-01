import '@testing-library/jest-dom/vitest';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TagInput } from '../../src/primitives/tag-input';

afterEach(cleanup);

describe('TagInput', () => {
  it('is an ordinary editable field under its accessible name', () => {
    const onChange = vi.fn();
    render(<TagInput aria-label="Team key" value="GEN" onChange={onChange} />);

    const field = screen.getByRole('textbox', { name: 'Team key' });
    expect(field).toHaveValue('GEN');
    expect(field).not.toHaveAttribute('aria-invalid');
    fireEvent.change(field, { target: { value: 'OPS' } });
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('says when the value was refused', () => {
    render(<TagInput aria-label="Team key" value="GEN" onChange={vi.fn()} invalid />);

    expect(screen.getByRole('textbox', { name: 'Team key' })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
  });
});
