import '@testing-library/jest-dom/vitest';

import { act, render, screen } from '@testing-library/react';
import * as React from 'react';
import { describe, expect, it } from 'vitest';

import { useFocusOnMount } from '../../src/hooks/use-focus-on-mount';

interface FieldProps {
  readonly enabled?: boolean;
  readonly forwardedRef?: React.Ref<HTMLInputElement>;
}

/** One field that asks for focus, beside another that can hold it. */
function Field({ enabled = true, forwardedRef }: FieldProps): React.JSX.Element {
  const focusRef = useFocusOnMount<HTMLInputElement>(enabled, forwardedRef);
  return (
    <>
      <input aria-label="Other" />
      <input aria-label="Name" ref={focusRef} />
    </>
  );
}

/** A host that inserts the field only after the person opens it. */
function Opener(): React.JSX.Element {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        Rename
      </button>
      {open ? <Field /> : null}
    </>
  );
}

describe('useFocusOnMount', () => {
  it('focuses the element when it mounts', () => {
    render(<Field />);
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();
  });

  it('focuses an element inserted after the host mounted', () => {
    render(<Opener />);
    act(() => {
      screen.getByRole('button', { name: 'Rename' }).click();
    });
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();
  });

  it('leaves focus alone when disabled', () => {
    render(<Field enabled={false} />);
    expect(screen.getByRole('textbox', { name: 'Name' })).not.toHaveFocus();
  });

  it('does not take focus back on a rerender', () => {
    const { rerender } = render(<Field />);
    const other = screen.getByRole('textbox', { name: 'Other' });
    act(() => {
      other.focus();
    });
    rerender(<Field />);
    expect(other).toHaveFocus();
  });

  it('also fills a ref the caller passes in', () => {
    const forwarded = React.createRef<HTMLInputElement>();
    render(<Field forwardedRef={forwarded} />);
    expect(forwarded.current).toBe(screen.getByRole('textbox', { name: 'Name' }));
  });
});
