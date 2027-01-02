/**
 * Mount the notice stack the app mounts, for a test that expects a failure to be said.
 *
 * @remarks
 * Import it for its side effect. A failure is a notice, never a block in the surface under test, so
 * without a `Toaster` there is nothing to find. Do not also render one in the test.
 */
import { Toaster, dismissAllNotices } from '@docket/ui/components';
import { render } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';

// jsdom has no pointer capture, which the notice asks for when a person presses it.
Object.defineProperty(Element.prototype, 'setPointerCapture', {
  configurable: true,
  writable: true,
  value: () => undefined,
});

beforeEach(() => {
  render(<Toaster />);
});

afterEach(() => {
  dismissAllNotices();
});
