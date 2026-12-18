import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ACTION_FEEDBACK_RESET_MS, ActionButton } from '../../src/primitives/action-button';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Press the button and let its action settle. */
async function press(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
}

it('says the action happened, announces it, then returns to rest after the timeout', async () => {
  const action = vi.fn(async () => true);
  render(
    <ActionButton
      label="Copy prompt"
      doneLabel="Copied"
      doneMessage="Prompt copied."
      onAction={action}
    />,
  );

  await press('Copy prompt');

  expect(action).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Copied' })).toHaveAttribute(
    'data-action-state',
    'done',
  );
  expect(screen.getByText('Prompt copied.')).toBeInTheDocument();

  act(() => {
    vi.advanceTimersByTime(ACTION_FEEDBACK_RESET_MS);
  });

  expect(screen.getByRole('button', { name: 'Copy prompt' })).toHaveAttribute(
    'data-action-state',
    'idle',
  );
  expect(screen.queryByText('Prompt copied.')).not.toBeInTheDocument();
});

it('says the action failed when it returns false or throws', async () => {
  render(
    <>
      <ActionButton label="Resend" doneLabel="Sent" doneMessage="Sent." onAction={() => false} />
      <ActionButton
        label="Copy"
        doneLabel="Copied"
        doneMessage="Copied."
        onAction={() => {
          throw new Error('denied');
        }}
      />
    </>,
  );

  await press('Resend');
  await press('Copy');

  expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(2);
  expect(screen.getAllByText("That didn't work. Try again.")).toHaveLength(2);
});

it('keeps every label in one cell so the button width does not change', async () => {
  render(
    <ActionButton
      label="Copy links"
      doneLabel="Copied"
      doneMessage="Copied."
      onAction={() => true}
    />,
  );
  const button = screen.getByRole('button', { name: 'Copy links' });
  const layers = [...button.children];

  expect(button).toHaveClass('grid');
  expect(layers).toHaveLength(3);
  for (const layer of layers) expect(layer).toHaveClass('col-start-1', 'row-start-1');
  expect(layers.filter((layer) => layer.classList.contains('invisible'))).toHaveLength(2);
});

it('ignores repeat presses while the action is still running', async () => {
  let finish: () => void = () => undefined;
  const action = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  render(<ActionButton label="Save" doneLabel="Saved" doneMessage="Saved." onAction={action} />);

  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await act(async () => {
    finish();
    await Promise.resolve();
  });

  expect(action).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Saved' })).toBeInTheDocument();
});
