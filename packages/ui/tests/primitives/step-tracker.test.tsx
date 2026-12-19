import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { StepTracker } from '../../src/primitives/step-tracker';

afterEach(cleanup);

const STAGES = ['Prompt', 'Reply', 'Review'] as const;

it('names every stage in order and marks the one the person is on', () => {
  render(<StepTracker aria-label="Import steps" steps={STAGES} current={1} />);
  const list = screen.getByRole('list', { name: 'Import steps' });
  const stages = within(list).getAllByRole('listitem');
  // A finished stage shows a check instead of its number.
  expect(stages.map((stage) => stage.textContent)).toEqual(['Prompt, done', '2Reply', '3Review']);
  expect(stages[1]).toHaveAttribute('aria-current', 'step');
  expect(stages[0]).not.toHaveAttribute('aria-current');
  expect(stages[2]).not.toHaveAttribute('aria-current');
});

it('tells assistive technology which stages are finished, since the check is hidden', () => {
  render(<StepTracker aria-label="Import steps" steps={STAGES} current={2} />);
  const stages = screen.getAllByRole('listitem');
  expect(stages[0]).toHaveTextContent('Prompt, done');
  expect(stages[1]).toHaveTextContent('Reply, done');
  expect(stages[2]).not.toHaveTextContent('done');
  expect(stages[2]).toHaveAttribute('aria-current', 'step');
});

it('shows the first stage as current with nothing finished yet', () => {
  render(<StepTracker aria-label="Setup steps" steps={['Schedule', 'Details']} current={0} />);
  const stages = screen.getAllByRole('listitem');
  expect(stages[0]).toHaveAttribute('aria-current', 'step');
  expect(stages.some((stage) => stage.textContent.includes('done'))).toBe(false);
});
