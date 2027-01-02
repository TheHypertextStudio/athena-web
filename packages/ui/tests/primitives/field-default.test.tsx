/**
 * Pins the field family's default treatment.
 *
 * @remarks
 * `fieldSurface` once fell back to `filled` while its own documentation and the design system both
 * said `outlined`, so every field that named no variant rendered a treatment nobody had chosen.
 * Nothing failed, because no test stated which variant "no variant" means. This one does.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Input, Select, Textarea } from '../../src/primitives/field';

describe('field default', () => {
  it('draws the outline when no variant is named, as the design system documents', () => {
    render(
      <>
        <Input aria-label="default" />
        <Input aria-label="outlined" variant="outlined" />
        <Input aria-label="filled" variant="filled" />
      </>,
    );
    const byDefault = screen.getByLabelText('default');

    // The default is the outlined treatment exactly, and not the filled one.
    expect(byDefault.className).toBe(screen.getByLabelText('outlined').className);
    expect(byDefault).toHaveClass('border-outline', 'bg-transparent');
    expect(byDefault.className).not.toBe(screen.getByLabelText('filled').className);
  });

  it('gives a textarea and a select the same default as an input', () => {
    render(
      <>
        <Textarea aria-label="notes" />
        <Select aria-label="choice">
          <option>a</option>
        </Select>
      </>,
    );

    expect(screen.getByLabelText('notes')).toHaveClass('border-outline', 'bg-transparent');
    expect(screen.getByLabelText('choice')).toHaveClass('border-outline', 'bg-transparent');
  });
});
